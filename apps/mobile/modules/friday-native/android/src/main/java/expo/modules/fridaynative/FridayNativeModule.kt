package expo.modules.fridaynative

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import androidx.core.content.ContextCompat
import expo.modules.interfaces.permissions.PermissionsResponseListener
import expo.modules.interfaces.permissions.PermissionsStatus
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlin.coroutines.resume

class FridayNativeModule : Module() {
  private val voiceController = FridayLiveVoiceController { event, payload ->
    sendEvent(event, payload)
  }

  private fun requireContext(): Context? =
    appContext.reactContext ?: appContext.currentActivity?.applicationContext

  private fun currentIntent(): Intent? =
    appContext.currentActivity?.intent ?: FridayIntentStore.latestIntent

  override fun definition() = ModuleDefinition {
    Name("FridayNative")

    Events("onVoiceState", "onVoiceToolCall", "onVoiceTranscript")

    Function("getLaunchArg") { key: String ->
      val context = requireContext() ?: return@Function null
      FridaySharedStore.launchArg(context, currentIntent(), key)
    }

    Function("mirrorDebugOverrides") {
      requireContext()?.let { FridaySharedStore.mirrorDebugOverrides(it, currentIntent()) }
    }

    Function("setSharedRefreshToken") { token: String? ->
      requireContext()?.let { FridaySharedStore.setSharedRefreshToken(it, token) }
    }

    Function("writeAppGroupValue") { key: String, value: String? ->
      requireContext()?.let { FridaySharedStore.writeAppGroupValue(it, key, value) }
    }

    Function("readAppGroupValue") { key: String ->
      val context = requireContext() ?: return@Function null
      FridaySharedStore.readAppGroupValue(context, key)
    }

    Function("takePendingIntentAction") {
      val context = requireContext() ?: return@Function null
      FridayIntentStore.takePendingAction(context)
    }

    AsyncFunction("startLiveVoice") Coroutine {
      wsUrl: String,
      idToken: String,
      voiceName: String,
      systemInstruction: String,
      toolsJson: String ->
      val context = requireContext() ?: return@Coroutine
      voiceController.start(
        context = context,
        wsUrl = wsUrl,
        idToken = idToken,
        voiceName = voiceName,
        systemInstruction = systemInstruction,
        toolsJson = toolsJson,
        requestRecordAudioPermission = { requestRecordAudioPermission(context) },
      )
    }

    Function("stopLiveVoice") {
      voiceController.stop()
    }

    Function("setVoiceMuted") { muted: Boolean ->
      voiceController.setMuted(muted)
    }

    Function("sendVoiceToolResponse") { callId: String?, name: String, responseJson: String ->
      voiceController.sendToolResponse(callId, name, responseJson)
    }

    OnDestroy {
      voiceController.destroy()
    }
  }

  private suspend fun requestRecordAudioPermission(context: Context): Boolean {
    if (
      ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) ==
      PackageManager.PERMISSION_GRANTED
    ) {
      return true
    }
    val permissions = appContext.permissions ?: return false
    return suspendCancellableCoroutine { continuation ->
      permissions.askForPermissions(
        PermissionsResponseListener { results ->
          val granted = results[Manifest.permission.RECORD_AUDIO]?.status == PermissionsStatus.GRANTED
          if (continuation.isActive) {
            continuation.resume(granted)
          }
        },
        Manifest.permission.RECORD_AUDIO,
      )
    }
  }
}
