package expo.modules.fridaynative

import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import kotlin.math.min
import kotlin.math.sqrt

internal data class VoiceToolCall(
  val callId: String,
  val name: String,
  val argsJson: String,
)

internal data class ParsedServerMessage(
  val setupComplete: Boolean = false,
  val toolCalls: List<VoiceToolCall> = emptyList(),
  val interrupted: Boolean = false,
  val inputTranscription: String? = null,
  val outputTranscription: String? = null,
  val audioChunksBase64: List<String> = emptyList(),
  val turnComplete: Boolean = false,
)

internal object FridayVoiceProtocol {
  const val MODEL_NAME = "models/gemini-4-live"
  const val DEFAULT_VOICE_NAME = "Aoede"
  const val INPUT_SAMPLE_RATE = 16_000
  const val OUTPUT_SAMPLE_RATE = 24_000
  const val INPUT_MIME_TYPE = "audio/pcm;rate=16000"
  const val PERMISSION_DENIED_ERROR =
    "Friday needs the microphone. Turn it on in Settings, then try again."
  const val MICROPHONE_UNAVAILABLE_ERROR =
    "Friday can't use the microphone right now."

  fun buildSetupMessage(
    voiceName: String,
    systemInstruction: String,
    toolsJson: String,
  ): String {
    val tools = JSONArray().apply {
      put(JSONObject().put("googleSearch", JSONObject()))
    }

    val parsedTools = runCatching { JSONArray(toolsJson) }.getOrNull()
    if (parsedTools != null && parsedTools.length() > 0) {
      val nonBlocking = JSONArray()
      for (i in 0 until parsedTools.length()) {
        val decl = parsedTools.optJSONObject(i) ?: continue
        val copy = JSONObject(decl.toString())
        copy.put("behavior", "NON_BLOCKING")
        nonBlocking.put(copy)
      }
      if (nonBlocking.length() > 0) {
        tools.put(JSONObject().put("functionDeclarations", nonBlocking))
      }
    }

    val prebuiltVoiceConfig = JSONObject().put(
      "voiceName",
      voiceName.ifEmpty { DEFAULT_VOICE_NAME },
    )
    val speechConfig = JSONObject().put(
      "voiceConfig",
      JSONObject().put("prebuiltVoiceConfig", prebuiltVoiceConfig),
    )
    val generationConfig = JSONObject()
      .put("responseModalities", JSONArray().put("AUDIO"))
      .put("speechConfig", speechConfig)
      .put("thinkingConfig", JSONObject().put("thinkingLevel", "HIGH"))

    val setup = JSONObject()
      .put("model", MODEL_NAME)
      .put("generationConfig", generationConfig)
      .put(
        "systemInstruction",
        JSONObject().put("parts", JSONArray().put(JSONObject().put("text", systemInstruction))),
      )
      .put("tools", tools)
      .put("inputAudioTranscription", JSONObject())
      .put("outputAudioTranscription", JSONObject())

    return JSONObject().put("setup", setup).toString()
  }

  fun buildRealtimeAudioMessage(pcmBase64: String): String {
    val audio = JSONObject()
      .put("mimeType", INPUT_MIME_TYPE)
      .put("data", pcmBase64)
    val realtimeInput = JSONObject().put("audio", audio)
    return JSONObject().put("realtimeInput", realtimeInput).toString()
  }

  fun buildToolResponseMessage(
    callId: String?,
    name: String,
    responseJson: String,
  ): String {
    val parsed: Any = runCatching {
      val trimmed = responseJson.trim()
      if (trimmed.isEmpty()) null else JSONTokener(trimmed).nextValue()
    }.getOrNull()?.takeIf { it is JSONObject || it is JSONArray } ?: JSONObject().put("status", "ok")

    val response = JSONObject()
      .put("name", name)
      .put("response", parsed)
    if (!callId.isNullOrEmpty()) {
      response.put("id", callId)
    }
    val toolResponse = JSONObject()
      .put("functionResponses", JSONArray().put(response))
    return JSONObject().put("toolResponse", toolResponse).toString()
  }

  fun parseServerMessage(rawJson: String): ParsedServerMessage? {
    val message = runCatching { JSONObject(rawJson) }.getOrNull() ?: return null
    val setupComplete = message.has("setupComplete") && !message.isNull("setupComplete")

    val toolCalls = mutableListOf<VoiceToolCall>()
    val calls = message.optJSONObject("toolCall")?.optJSONArray("functionCalls")
    if (calls != null) {
      for (i in 0 until calls.length()) {
        val call = calls.optJSONObject(i) ?: continue
        val name = call.optString("name", "")
        val callId = call.optString("id", "")
        val args = call.optJSONObject("args") ?: JSONObject()
        toolCalls.add(VoiceToolCall(callId = callId, name = name, argsJson = args.toString()))
      }
    }

    var interrupted = false
    var inputTranscription: String? = null
    var outputTranscription: String? = null
    val audioChunks = mutableListOf<String>()
    var turnComplete = false

    val content = message.optJSONObject("serverContent")
    if (content != null) {
      interrupted = content.optBoolean("interrupted", false)

      val inputObj = content.optJSONObject("inputTranscription")
      if (inputObj != null && inputObj.has("text") && !inputObj.isNull("text")) {
        inputTranscription = inputObj.opt("text") as? String
      }

      val outputObj = content.optJSONObject("outputTranscription")
      if (outputObj != null && outputObj.has("text") && !outputObj.isNull("text")) {
        outputTranscription = outputObj.opt("text") as? String
      }

      val parts = content.optJSONObject("modelTurn")?.optJSONArray("parts")
      if (parts != null) {
        for (i in 0 until parts.length()) {
          val part = parts.optJSONObject(i) ?: continue
          val data = part.optJSONObject("inlineData")?.opt("data") as? String
          if (!data.isNullOrEmpty()) {
            audioChunks.add(data)
          }
        }
      }

      val status = content.opt("interactionStatus") as? String
      turnComplete =
        (content.optBoolean("turnComplete", false) && status != "IN_PROGRESS") ||
        status == "IDLE"
    }

    return ParsedServerMessage(
      setupComplete = setupComplete,
      toolCalls = toolCalls,
      interrupted = interrupted,
      inputTranscription = inputTranscription,
      outputTranscription = outputTranscription,
      audioChunksBase64 = audioChunks,
      turnComplete = turnComplete,
    )
  }

  fun closeErrorMessage(closeReason: String?, httpStatusCode: Int): String =
    when {
      !closeReason.isNullOrEmpty() -> closeReason
      httpStatusCode == 429 -> "You've used today's Friday Cloud allowance."
      httpStatusCode == 403 -> "Friday Cloud isn't open for your account yet."
      else -> "The conversation was cut off."
    }

  fun computeInputLevel(pcm16Le: ByteArray, length: Int = pcm16Le.size): Float =
    computeRmsLevel(pcm16Le, length, gain = 6f)

  fun computeOutputLevel(pcm16Le: ByteArray, length: Int = pcm16Le.size): Float =
    computeRmsLevel(pcm16Le, length, gain = 5f)

  private fun computeRmsLevel(pcm16Le: ByteArray, length: Int, gain: Float): Float {
    val count = length / 2
    if (count <= 0) return 0f
    var energy = 0.0
    var i = 0
    while (i + 1 < count * 2) {
      val lo = pcm16Le[i].toInt() and 0xFF
      val hi = pcm16Le[i + 1].toInt()
      val sample = ((hi shl 8) or lo).toShort()
      val normalized = sample / 32768.0
      energy += normalized * normalized
      i += 2
    }
    return min(1f, (sqrt(energy / count) * gain).toFloat())
  }
}
