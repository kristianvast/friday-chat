package expo.modules.fridaynative

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class FridayVoiceProtocolTest {
  @Test
  fun buildSetupMessageMatchesSwiftWireFormat() {
    val toolsJson = """[{"name":"friday_remember","description":"Save note"}]"""
    val raw = FridayVoiceProtocol.buildSetupMessage(
      voiceName = "",
      systemInstruction = "Be concise.",
      toolsJson = toolsJson,
    )
    val root = JSONObject(raw)
    val setup = root.getJSONObject("setup")
    assertEquals("models/gemini-4-live", setup.getString("model"))

    val genConfig = setup.getJSONObject("generationConfig")
    assertEquals("AUDIO", genConfig.getJSONArray("responseModalities").getString(0))
    assertEquals(
      "Aoede",
      genConfig.getJSONObject("speechConfig")
        .getJSONObject("voiceConfig")
        .getJSONObject("prebuiltVoiceConfig")
        .getString("voiceName"),
    )
    assertEquals("HIGH", genConfig.getJSONObject("thinkingConfig").getString("thinkingLevel"))

    val sysParts = setup.getJSONObject("systemInstruction").getJSONArray("parts")
    assertEquals("Be concise.", sysParts.getJSONObject(0).getString("text"))

    val tools = setup.getJSONArray("tools")
    assertEquals(2, tools.length())
    assertTrue(tools.getJSONObject(0).has("googleSearch"))
    val decls = tools.getJSONObject(1).getJSONArray("functionDeclarations")
    assertEquals(1, decls.length())
    assertEquals("friday_remember", decls.getJSONObject(0).getString("name"))
    assertEquals("NON_BLOCKING", decls.getJSONObject(0).getString("behavior"))

    assertTrue(setup.has("inputAudioTranscription"))
    assertTrue(setup.has("outputAudioTranscription"))
  }

  @Test
  fun buildSetupMessageOmitsFunctionDeclarationsWhenToolsEmpty() {
    val raw = FridayVoiceProtocol.buildSetupMessage(
      voiceName = "Puck",
      systemInstruction = "Hi",
      toolsJson = "[]",
    )
    val setup = JSONObject(raw).getJSONObject("setup")
    assertEquals(
      "Puck",
      setup.getJSONObject("generationConfig")
        .getJSONObject("speechConfig")
        .getJSONObject("voiceConfig")
        .getJSONObject("prebuiltVoiceConfig")
        .getString("voiceName"),
    )
    val tools = setup.getJSONArray("tools")
    assertEquals(1, tools.length())
    assertTrue(tools.getJSONObject(0).has("googleSearch"))
  }

  @Test
  fun buildRealtimeAudioMessageEncodesMimeAndPayload() {
    val raw = FridayVoiceProtocol.buildRealtimeAudioMessage("AAAA")
    val audio = JSONObject(raw).getJSONObject("realtimeInput").getJSONObject("audio")
    assertEquals("audio/pcm;rate=16000", audio.getString("mimeType"))
    assertEquals("AAAA", audio.getString("data"))
  }

  @Test
  fun buildToolResponseMessageHandlesCallIdAndFallbackJson() {
    val withId = FridayVoiceProtocol.buildToolResponseMessage(
      callId = "call-1",
      name = "friday_remember",
      responseJson = """{"saved":true}""",
    )
    val fn1 = JSONObject(withId)
      .getJSONObject("toolResponse")
      .getJSONArray("functionResponses")
      .getJSONObject(0)
    assertEquals("call-1", fn1.getString("id"))
    assertEquals("friday_remember", fn1.getString("name"))
    assertTrue(fn1.getJSONObject("response").getBoolean("saved"))

    val withoutId = FridayVoiceProtocol.buildToolResponseMessage(
      callId = null,
      name = "friday_remember",
      responseJson = "not-json",
    )
    val fn2 = JSONObject(withoutId)
      .getJSONObject("toolResponse")
      .getJSONArray("functionResponses")
      .getJSONObject(0)
    assertFalse(fn2.has("id"))
    assertEquals("ok", fn2.getJSONObject("response").getString("status"))
  }

  @Test
  fun parseServerMessageExtractsSetupToolsTranscriptAudioAndTurnState() {
    val raw = """
      {
        "setupComplete": {},
        "toolCall": {
          "functionCalls": [
            {"id": "c1", "name": "friday_today", "args": {"day": "today"}}
          ]
        },
        "serverContent": {
          "interrupted": true,
          "inputTranscription": {"text": "hello "},
          "outputTranscription": {"text": "hi there"},
          "modelTurn": {
            "parts": [
              {"inlineData": {"mimeType": "audio/pcm", "data": "AQID"}}
            ]
          },
          "turnComplete": true,
          "interactionStatus": "IDLE"
        }
      }
    """.trimIndent()

    val parsed = FridayVoiceProtocol.parseServerMessage(raw)!!
    assertTrue(parsed.setupComplete)
    assertEquals(1, parsed.toolCalls.size)
    assertEquals("c1", parsed.toolCalls[0].callId)
    assertEquals("friday_today", parsed.toolCalls[0].name)
    assertEquals("""{"day":"today"}""", parsed.toolCalls[0].argsJson)
    assertTrue(parsed.interrupted)
    assertEquals("hello ", parsed.inputTranscription)
    assertEquals("hi there", parsed.outputTranscription)
    assertEquals(listOf("AQID"), parsed.audioChunksBase64)
    assertTrue(parsed.turnComplete)
  }

  @Test
  fun parseServerMessageKeepsTurnOpenWhileInProgress() {
    val raw = """{"serverContent":{"turnComplete":true,"interactionStatus":"IN_PROGRESS"}}"""
    val parsed = FridayVoiceProtocol.parseServerMessage(raw)!!
    assertFalse(parsed.turnComplete)
  }

  @Test
  fun closeErrorMessageMatchesSwiftMapping() {
    assertEquals("Server closed", FridayVoiceProtocol.closeErrorMessage("Server closed", 429))
    assertEquals(
      "You've used today's Friday Cloud allowance.",
      FridayVoiceProtocol.closeErrorMessage(null, 429),
    )
    assertEquals(
      "Friday Cloud isn't open for your account yet.",
      FridayVoiceProtocol.closeErrorMessage("", 403),
    )
    assertEquals(
      "The conversation was cut off.",
      FridayVoiceProtocol.closeErrorMessage(null, 500),
    )
  }

  @Test
  fun computeLevelsReturnsZeroForSilenceAndClampsLoudSignal() {
    assertEquals(0f, FridayVoiceProtocol.computeInputLevel(ByteArray(8)), 0.0001f)
    assertEquals(0f, FridayVoiceProtocol.computeOutputLevel(ByteArray(8)), 0.0001f)

    val loud = byteArrayOf(0xFF.toByte(), 0x7F, 0xFF.toByte(), 0x7F)
    assertEquals(1f, FridayVoiceProtocol.computeInputLevel(loud), 0.0001f)
    assertEquals(1f, FridayVoiceProtocol.computeOutputLevel(loud), 0.0001f)
  }

  @Test
  fun intentStoreParsesShortcutExtrasAndDeepLinks() {
    assertEquals(
      mapOf("type" to "voice"),
      FridayIntentStore.parseAction("voice", null, null),
    )
    assertEquals(
      mapOf("type" to "ask", "text" to "What's on today?"),
      FridayIntentStore.parseAction("ask", "What's on today?", null),
    )
    assertEquals(
      mapOf("type" to "ask", "text" to "hello world"),
      FridayIntentStore.parseAction(null, null, "friday://ask?text=hello+world"),
    )
    assertEquals(
      mapOf("type" to "voice"),
      FridayIntentStore.parseAction(null, null, "friday-preview://voice"),
    )
    assertEquals(
      mapOf("type" to "remember"),
      FridayIntentStore.parseAction("remember", null, null),
    )
    assertNull(FridayIntentStore.parseAction(null, null, "https://example.com/ask"))
  }
}
