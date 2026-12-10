package expo.modules.fridaynative

import android.annotation.SuppressLint
import android.content.Context
import android.media.AudioAttributes
import android.media.AudioDeviceInfo
import android.media.AudioFocusRequest
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioRecord
import android.media.AudioTrack
import android.media.MediaRecorder
import android.media.audiofx.AcousticEchoCanceler
import android.media.audiofx.NoiseSuppressor
import android.os.Build
import android.os.Process
import android.util.Log
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger

internal class FridayVoiceAudio(
  private val context: Context,
  private val onMicrophone: (ByteArray, Float) -> Unit,
  private val onOutputLevel: (Float) -> Unit,
  private val onPlaybackFinished: () -> Unit,
  private val onInterruption: () -> Unit,
  private val onFailure: (String) -> Unit,
) {
  private data class PlaybackChunk(val generation: Int, val pcm: ByteArray)

  private val audioManager = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
  private val running = AtomicBoolean(false)
  private val generation = AtomicInteger(0)
  private val queuedChunks = AtomicInteger(0)
  private val playbackQueue = LinkedBlockingQueue<PlaybackChunk>()
  private val trackLock = Any()

  private var audioRecord: AudioRecord? = null
  private var echoCanceler: AcousticEchoCanceler? = null
  private var noiseSuppressor: NoiseSuppressor? = null
  private var audioTrack: AudioTrack? = null
  private var recordThread: Thread? = null
  private var playbackThread: Thread? = null

  private var previousAudioMode: Int = AudioManager.MODE_NORMAL
  private var previousSpeakerphone: Boolean = false
  private var focusRequest: AudioFocusRequest? = null
  private var hasAudioFocus = false
  private var writtenFrames: Long = 0L

  val isPlaying: Boolean
    get() = queuedChunks.get() > 0

  private val focusChangeListener = AudioManager.OnAudioFocusChangeListener { focusChange ->
    if (
      focusChange == AudioManager.AUDIOFOCUS_LOSS ||
      focusChange == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT
    ) {
      if (running.get()) {
        onInterruption()
      }
    }
  }

  @SuppressLint("MissingPermission")
  fun start() {
    configureAudioSession()
    try {
      val minRecBuf = AudioRecord.getMinBufferSize(
        FridayVoiceProtocol.INPUT_SAMPLE_RATE,
        AudioFormat.CHANNEL_IN_MONO,
        AudioFormat.ENCODING_PCM_16BIT,
      )
      if (minRecBuf <= 0) {
        throw IllegalStateException(FridayVoiceProtocol.MICROPHONE_UNAVAILABLE_ERROR)
      }
      val recBufferSize = maxOf(minRecBuf * 2, 4096)
      val record = AudioRecord(
        MediaRecorder.AudioSource.VOICE_COMMUNICATION,
        FridayVoiceProtocol.INPUT_SAMPLE_RATE,
        AudioFormat.CHANNEL_IN_MONO,
        AudioFormat.ENCODING_PCM_16BIT,
        recBufferSize,
      )
      if (record.state != AudioRecord.STATE_INITIALIZED) {
        record.release()
        throw IllegalStateException(FridayVoiceProtocol.MICROPHONE_UNAVAILABLE_ERROR)
      }
      audioRecord = record

      if (AcousticEchoCanceler.isAvailable()) {
        runCatching {
          AcousticEchoCanceler.create(record.audioSessionId)?.also { aec ->
            aec.enabled = true
            echoCanceler = aec
          }
        }.onFailure { err ->
          Log.w(TAG, "echo cancelling unavailable: ${err.message}")
        }
      }
      if (NoiseSuppressor.isAvailable()) {
        runCatching {
          NoiseSuppressor.create(record.audioSessionId)?.also { ns ->
            ns.enabled = true
            noiseSuppressor = ns
          }
        }.onFailure { err ->
          Log.w(TAG, "noise suppressor unavailable: ${err.message}")
        }
      }

      val minTrackBuf = AudioTrack.getMinBufferSize(
        FridayVoiceProtocol.OUTPUT_SAMPLE_RATE,
        AudioFormat.CHANNEL_OUT_MONO,
        AudioFormat.ENCODING_PCM_16BIT,
      )
      val trackBufferSize = maxOf(minTrackBuf * 2, 4800)
      val track = AudioTrack.Builder()
        .setAudioAttributes(
          AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
            .build(),
        )
        .setAudioFormat(
          AudioFormat.Builder()
            .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
            .setSampleRate(FridayVoiceProtocol.OUTPUT_SAMPLE_RATE)
            .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
            .build(),
        )
        .setBufferSizeInBytes(trackBufferSize)
        .setTransferMode(AudioTrack.MODE_STREAM)
        .build()

      if (track.state != AudioTrack.STATE_INITIALIZED) {
        track.release()
        throw IllegalStateException("Friday couldn't start voice playback.")
      }
      audioTrack = track
      writtenFrames = 0L

      running.set(true)
      record.startRecording()
      track.play()

      recordThread = Thread(::captureLoop, "FridayVoiceCapture").apply {
        isDaemon = true
        start()
      }
      playbackThread = Thread(::playbackLoop, "FridayVoicePlayback").apply {
        isDaemon = true
        start()
      }
    } catch (t: Throwable) {
      stop()
      throw t
    }
  }

  fun play(pcm: ByteArray) {
    if (!running.get() || pcm.size < 2) return
    val gen = generation.get()
    queuedChunks.incrementAndGet()
    playbackQueue.offer(PlaybackChunk(gen, pcm))
  }

  fun flush() {
    generation.incrementAndGet()
    playbackQueue.clear()
    queuedChunks.set(0)
    synchronized(trackLock) {
      val track = audioTrack ?: return
      if (!running.get()) return
      runCatching {
        track.pause()
        track.flush()
        writtenFrames = 0L
        track.play()
      }
    }
  }

  fun stop() {
    running.set(false)
    generation.incrementAndGet()
    playbackQueue.clear()
    queuedChunks.set(0)

    recordThread?.interrupt()
    playbackThread?.interrupt()
    recordThread = null
    playbackThread = null

    runCatching { echoCanceler?.release() }
    echoCanceler = null
    runCatching { noiseSuppressor?.release() }
    noiseSuppressor = null

    runCatching {
      audioRecord?.let { rec ->
        if (rec.recordingState == AudioRecord.RECORDSTATE_RECORDING) {
          rec.stop()
        }
        rec.release()
      }
    }
    audioRecord = null

    synchronized(trackLock) {
      runCatching {
        audioTrack?.let { track ->
          if (track.playState == AudioTrack.PLAYSTATE_PLAYING) {
            track.pause()
            track.flush()
          }
          track.stop()
          track.release()
        }
      }
      audioTrack = null
      writtenFrames = 0L
    }

    restoreAudioSession()
  }

  private fun captureLoop() {
    Process.setThreadPriority(Process.THREAD_PRIORITY_AUDIO)
    val buffer = ByteArray(2048)
    while (running.get() && !Thread.currentThread().isInterrupted) {
      val rec = audioRecord ?: break
      val read = try {
        rec.read(buffer, 0, buffer.size)
      } catch (_: Throwable) {
        break
      }
      if (read > 0) {
        val pcm = buffer.copyOf(read)
        val level = FridayVoiceProtocol.computeInputLevel(pcm, read)
        onMicrophone(pcm, level)
      } else if (read < 0) {
        if (running.get()) {
          onFailure(FridayVoiceProtocol.MICROPHONE_UNAVAILABLE_ERROR)
        }
        break
      }
    }
  }

  private fun playbackLoop() {
    Process.setThreadPriority(Process.THREAD_PRIORITY_AUDIO)
    val subChunkBytes = FridayVoiceProtocol.OUTPUT_SAMPLE_RATE * 2 / 25
    while (running.get() && !Thread.currentThread().isInterrupted) {
      val chunk = try {
        playbackQueue.take()
      } catch (_: InterruptedException) {
        break
      }
      if (chunk.generation != generation.get()) {
        continue
      }

      var offset = 0
      val data = chunk.pcm
      while (offset < data.size && running.get() && chunk.generation == generation.get()) {
        val count = minOf(subChunkBytes, data.size - offset)
        val slice = if (offset == 0 && count == data.size) data else data.copyOfRange(offset, offset + count)
        val level = FridayVoiceProtocol.computeOutputLevel(slice, slice.size)
        onOutputLevel(level)

        val written = synchronized(trackLock) {
          val track = audioTrack
          if (track == null || !running.get() || chunk.generation != generation.get()) {
            -1
          } else {
            val n = track.write(slice, 0, slice.size, AudioTrack.WRITE_BLOCKING)
            if (n > 0) writtenFrames += (n / 2).toLong()
            n
          }
        }
        if (written <= 0) break
        offset += count
      }

      if (chunk.generation == generation.get()) {
        val remaining = queuedChunks.decrementAndGet()
        if (remaining <= 0) {
          queuedChunks.set(0)
          waitForTrackDrain(chunk.generation)
          if (running.get() && chunk.generation == generation.get() && queuedChunks.get() == 0) {
            onPlaybackFinished()
          }
        }
      }
    }
  }

  private fun waitForTrackDrain(expectedGeneration: Int) {
    val deadline = System.currentTimeMillis() + 600L
    while (
      running.get() &&
      expectedGeneration == generation.get() &&
      queuedChunks.get() == 0 &&
      System.currentTimeMillis() < deadline
    ) {
      val head = synchronized(trackLock) {
        audioTrack?.playbackHeadPosition?.toLong()?.and(0xFFFFFFFFL) ?: return
      }
      if (head >= writtenFrames) return
      try {
        Thread.sleep(20L)
      } catch (_: InterruptedException) {
        return
      }
    }
  }

  @Suppress("DEPRECATION")
  private fun configureAudioSession() {
    previousAudioMode = audioManager.mode
    previousSpeakerphone = audioManager.isSpeakerphoneOn

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val req = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
        .setAudioAttributes(
          AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
            .build(),
        )
        .setOnAudioFocusChangeListener(focusChangeListener)
        .build()
      focusRequest = req
      hasAudioFocus = audioManager.requestAudioFocus(req) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED
    } else {
      hasAudioFocus = audioManager.requestAudioFocus(
        focusChangeListener,
        AudioManager.STREAM_VOICE_CALL,
        AudioManager.AUDIOFOCUS_GAIN_TRANSIENT,
      ) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED
    }

    audioManager.mode = AudioManager.MODE_IN_COMMUNICATION
    routeToSpeakerIfNoExternalDevice()
  }

  @Suppress("DEPRECATION")
  private fun routeToSpeakerIfNoExternalDevice() {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      val devices = audioManager.availableCommunicationDevices
      val external = devices.firstOrNull { device ->
        device.type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO ||
          device.type == AudioDeviceInfo.TYPE_BLE_HEADSET ||
          device.type == AudioDeviceInfo.TYPE_WIRED_HEADSET ||
          device.type == AudioDeviceInfo.TYPE_USB_HEADSET
      }
      if (external != null) {
        audioManager.setCommunicationDevice(external)
      } else {
        val speaker = devices.firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER }
        if (speaker != null) {
          audioManager.setCommunicationDevice(speaker)
        }
      }
    } else {
      val hasExternal = audioManager.isBluetoothScoOn || audioManager.isWiredHeadsetOn
      audioManager.isSpeakerphoneOn = !hasExternal
    }
  }

  @Suppress("DEPRECATION")
  private fun restoreAudioSession() {
    runCatching {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        audioManager.clearCommunicationDevice()
      } else {
        audioManager.isSpeakerphoneOn = previousSpeakerphone
      }
      audioManager.mode = previousAudioMode
      if (hasAudioFocus) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
          focusRequest?.let { audioManager.abandonAudioFocusRequest(it) }
        } else {
          audioManager.abandonAudioFocus(focusChangeListener)
        }
        hasAudioFocus = false
        focusRequest = null
      }
    }
  }

  companion object {
    private const val TAG = "FridayVoiceAudio"
  }
}
