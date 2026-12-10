package expo.modules.fridaynative

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Base64
import android.util.Log
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import java.util.concurrent.TimeUnit
import kotlin.math.max

internal class FridayLiveVoiceController(
  private val emit: (String, Map<String, Any?>) -> Unit,
) {
  private val mainHandler = Handler(Looper.getMainLooper())
  private var audio: FridayVoiceAudio? = null
  private var socket: WebSocket? = null
  private var httpClient: OkHttpClient? = null
  private var ready = false
  private var muted = false
  private var ended = true
  private var heard = ""
  private var said = ""
  private var inputLevel = 0f
  private var outputLevel = 0f
  private var line = ""
  private var phase = "ended"
  private var lastLevelEmitMs = 0L

  suspend fun start(
    context: Context,
    wsUrl: String,
    idToken: String,
    voiceName: String,
    systemInstruction: String,
    toolsJson: String,
    requestRecordAudioPermission: suspend () -> Boolean,
  ) {
    runOnMainSync {
      stopInternal(reason = null, emitEnd = false)
      ended = false
      ready = false
      muted = false
      heard = ""
      said = ""
      line = ""
      inputLevel = 0f
      outputLevel = 0f
      phase = "connecting"
      emitState()
    }

    val granted = requestRecordAudioPermission()
    if (!granted) {
      mainHandler.post {
        stopInternal(reason = FridayVoiceProtocol.PERMISSION_DENIED_ERROR, emitEnd = true)
      }
      return
    }

    val audioError: String? = runOnMainSync {
      if (ended) return@runOnMainSync null
      try {
        val voiceAudio = FridayVoiceAudio(
          context = context.applicationContext,
          onMicrophone = { pcm, level ->
            mainHandler.post { handleMicrophone(pcm, level) }
          },
          onOutputLevel = { level ->
            mainHandler.post {
              if (ended) return@post
              outputLevel = max(level, outputLevel * 0.7f)
              emitLevelIfDue()
            }
          },
          onPlaybackFinished = {
            mainHandler.post { updatePhase() }
          },
          onInterruption = {
            mainHandler.post { stopInternal(reason = null, emitEnd = true) }
          },
          onFailure = { reason ->
            mainHandler.post { stopInternal(reason = reason, emitEnd = true) }
          },
        )
        voiceAudio.start()
        audio = voiceAudio
        null
      } catch (t: Throwable) {
        t.message ?: FridayVoiceProtocol.MICROPHONE_UNAVAILABLE_ERROR
      }
    }

    if (audioError != null) {
      mainHandler.post {
        stopInternal(reason = audioError, emitEnd = true)
      }
      return
    }

    mainHandler.post {
      if (ended) return@post
      val request = try {
        Request.Builder()
          .url(wsUrl)
          .header("Authorization", "Bearer $idToken")
          .build()
      } catch (t: Throwable) {
        stopInternal(reason = t.message ?: "Invalid voice server URL.", emitEnd = true)
        return@post
      }

      val client = OkHttpClient.Builder()
        .readTimeout(0, TimeUnit.MILLISECONDS)
        .build()
      httpClient = client

      val setupJson = FridayVoiceProtocol.buildSetupMessage(
        voiceName = voiceName,
        systemInstruction = systemInstruction,
        toolsJson = toolsJson,
      )

      val ws = client.newWebSocket(
        request,
        object : WebSocketListener() {
          override fun onOpen(webSocket: WebSocket, response: Response) {
            mainHandler.post {
              if (socket !== webSocket || ended) return@post
              if (!webSocket.send(setupJson)) {
                Log.w(TAG, "failed to send setup message")
              }
            }
          }

          override fun onMessage(webSocket: WebSocket, text: String) {
            mainHandler.post {
              if (socket !== webSocket || ended) return@post
              handleServerMessage(text)
            }
          }

          override fun onMessage(webSocket: WebSocket, bytes: ByteString) {
            val text = bytes.utf8()
            mainHandler.post {
              if (socket !== webSocket || ended) return@post
              handleServerMessage(text)
            }
          }

          override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
            webSocket.close(1000, null)
            mainHandler.post {
              if (socket !== webSocket || ended) return@post
              val message = FridayVoiceProtocol.closeErrorMessage(reason, 0)
              stopInternal(reason = message, emitEnd = true)
            }
          }

          override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
            mainHandler.post {
              if (socket !== webSocket || ended) return@post
              val message = FridayVoiceProtocol.closeErrorMessage(reason, 0)
              stopInternal(reason = message, emitEnd = true)
            }
          }

          override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
            val status = response?.code ?: 0
            mainHandler.post {
              if (socket !== webSocket || ended) return@post
              val message = FridayVoiceProtocol.closeErrorMessage(null, status)
              stopInternal(reason = message, emitEnd = true)
            }
          }
        },
      )
      socket = ws
    }
  }

  fun setMuted(next: Boolean) {
    mainHandler.post {
      muted = next
      if (next) inputLevel = 0f
      emitState()
    }
  }

  fun sendToolResponse(callId: String?, name: String, responseJson: String) {
    mainHandler.post {
      if (!ready || ended) return@post
      val payload = FridayVoiceProtocol.buildToolResponseMessage(callId, name, responseJson)
      sendText(payload)
    }
  }

  fun stop() {
    mainHandler.post {
      stopInternal(reason = null, emitEnd = true)
    }
  }

  fun destroy() {
    mainHandler.post {
      stopInternal(reason = null, emitEnd = false)
    }
  }

  private fun handleServerMessage(rawJson: String) {
    val parsed = FridayVoiceProtocol.parseServerMessage(rawJson) ?: return
    if (parsed.setupComplete) {
      ready = true
    }

    for (call in parsed.toolCalls) {
      emit(
        "onVoiceToolCall",
        mapOf(
          "callId" to call.callId,
          "name" to call.name,
          "argsJson" to call.argsJson,
        ),
      )
    }

    if (parsed.interrupted) {
      audio?.flush()
      commitTurn()
    }

    if (parsed.inputTranscription != null) {
      if (said.isNotEmpty()) commitTurn()
      heard += parsed.inputTranscription
      line = heard.trim()
    }

    if (parsed.outputTranscription != null) {
      said += parsed.outputTranscription
      line = said.trim()
    }

    for (encoded in parsed.audioChunksBase64) {
      val pcm = runCatching { Base64.decode(encoded, Base64.DEFAULT) }.getOrNull()
      if (pcm != null && pcm.isNotEmpty()) {
        audio?.play(pcm)
      }
    }

    if (parsed.turnComplete) {
      commitTurn()
    }

    updatePhase()
  }

  private fun handleMicrophone(pcm: ByteArray, level: Float) {
    if (ended) return
    inputLevel = if (muted) 0f else max(level, inputLevel * 0.7f)
    emitLevelIfDue()
    if (!ready || muted) return
    val encoded = Base64.encodeToString(pcm, Base64.NO_WRAP)
    sendText(FridayVoiceProtocol.buildRealtimeAudioMessage(encoded))
  }

  private fun updatePhase() {
    if (ended) return
    phase = when {
      !ready -> "connecting"
      audio?.isPlaying == true -> "speaking"
      else -> "listening"
    }
    if (phase != "speaking") {
      outputLevel = 0f
    }
    emitState()
  }

  private fun commitTurn() {
    val userText = heard.trim()
    val fridayText = said.trim()
    val turns = mutableListOf<Map<String, String>>()
    if (userText.isNotEmpty()) {
      turns.add(mapOf("role" to "user", "text" to userText))
    }
    if (fridayText.isNotEmpty()) {
      turns.add(mapOf("role" to "friday", "text" to fridayText))
    }
    heard = ""
    said = ""
    if (turns.isNotEmpty()) {
      emit("onVoiceTranscript", mapOf("messages" to turns))
    }
  }

  private fun stopInternal(reason: String?, emitEnd: Boolean) {
    if (ended && !emitEnd) return
    commitTurn()
    ended = true
    ready = false
    phase = "ended"

    val ws = socket
    socket = null
    ws?.close(1000, null)

    httpClient?.dispatcher?.executorService?.shutdown()
    httpClient = null

    audio?.stop()
    audio = null

    inputLevel = 0f
    outputLevel = 0f

    if (emitEnd) {
      val payload = mutableMapOf<String, Any?>(
        "phase" to "ended",
        "line" to line,
        "inputLevel" to 0.0,
        "outputLevel" to 0.0,
        "muted" to muted,
      )
      if (reason != null) {
        payload["error"] = reason
      }
      emit("onVoiceState", payload)
    }
  }

  private fun emitState() {
    emit(
      "onVoiceState",
      mapOf(
        "phase" to phase,
        "line" to line,
        "inputLevel" to inputLevel.toDouble(),
        "outputLevel" to outputLevel.toDouble(),
        "muted" to muted,
      ),
    )
  }

  private fun emitLevelIfDue() {
    val now = SystemClock.elapsedRealtime()
    if (now - lastLevelEmitMs < 80L) return
    lastLevelEmitMs = now
    emitState()
  }

  private fun sendText(text: String) {
    val ws = socket ?: return
    if (!ws.send(text)) {
      Log.w(TAG, "send failed")
    }
  }

  private fun <T> runOnMainSync(block: () -> T): T {
    if (Looper.myLooper() == Looper.getMainLooper()) {
      return block()
    }
    val latch = java.util.concurrent.CountDownLatch(1)
    var result: Result<T>? = null
    mainHandler.post {
      result = runCatching(block)
      latch.countDown()
    }
    latch.await()
    return result!!.getOrThrow()
  }

  companion object {
    private const val TAG = "FridayLiveVoice"
  }
}
