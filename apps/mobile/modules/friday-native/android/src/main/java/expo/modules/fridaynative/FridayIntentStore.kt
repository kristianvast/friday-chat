package expo.modules.fridaynative

import android.content.Context
import android.content.Intent
import org.json.JSONObject
import java.net.URI
import java.net.URLDecoder

internal object FridayIntentStore {
  const val EXTRA_INTENT_TYPE = "friday_intent_type"
  const val EXTRA_INTENT_TEXT = "friday_intent_text"
  private const val PENDING_ACTION_KEY = "friday.pendingIntentAction"

  @Volatile
  var latestIntent: Intent? = null
    private set

  fun recordIntent(context: Context, intent: Intent?) {
    if (intent == null) return
    latestIntent = intent
    val action = parseAction(
      actionTypeExtra = intent.getStringExtra(EXTRA_INTENT_TYPE),
      textExtra = intent.getStringExtra(EXTRA_INTENT_TEXT),
      dataUri = intent.dataString,
    ) ?: return
    val json = JSONObject()
    for ((key, value) in action) {
      json.put(key, value)
    }
    FridaySharedStore.appGroup(context).edit()
      .putString(PENDING_ACTION_KEY, json.toString())
      .apply()
  }

  fun takePendingAction(context: Context): Map<String, String>? {
    val prefs = FridaySharedStore.appGroup(context)
    val raw = prefs.getString(PENDING_ACTION_KEY, null) ?: return null
    prefs.edit().remove(PENDING_ACTION_KEY).apply()
    return decodeActionJson(raw)
  }

  internal fun parseAction(
    actionTypeExtra: String?,
    textExtra: String?,
    dataUri: String?,
  ): Map<String, String>? {
    val explicitType = actionTypeExtra?.trim()?.lowercase()?.takeIf(String::isNotEmpty)
    if (explicitType != null) {
      return buildAction(explicitType, textExtra)
    }

    val rawUri = dataUri?.trim()?.takeIf(String::isNotEmpty) ?: return null
    val parsed = runCatching { URI(rawUri) }.getOrNull() ?: return null
    val scheme = parsed.scheme?.lowercase() ?: return null
    if (scheme != "friday" && scheme != "friday-dev" && scheme != "friday-preview") {
      return null
    }
    val host = parsed.host?.lowercase() ?: return null
    if (host != "ask" && host != "voice" && host != "remember") {
      return null
    }
    val queryText = extractQueryParam(parsed.rawQuery, "text")
    return buildAction(host, queryText)
  }

  internal fun decodeActionJson(raw: String): Map<String, String>? {
    val json = runCatching { JSONObject(raw) }.getOrNull() ?: return null
    val result = LinkedHashMap<String, String>()
    val keys = json.keys()
    while (keys.hasNext()) {
      val key = keys.next()
      val value = json.opt(key) as? String ?: continue
      result[key] = value
    }
    return result.takeIf { it.isNotEmpty() }
  }

  private fun buildAction(type: String, text: String?): Map<String, String>? =
    when (type) {
      "voice" -> mapOf("type" to "voice")
      "ask" -> if (text != null) mapOf("type" to "ask", "text" to text) else mapOf("type" to "ask", "text" to "")
      "remember" -> if (text != null) mapOf("type" to "remember", "text" to text) else mapOf("type" to "remember")
      else -> null
    }

  private fun extractQueryParam(rawQuery: String?, name: String): String? {
    if (rawQuery.isNullOrEmpty()) return null
    for (part in rawQuery.split('&')) {
      val idx = part.indexOf('=')
      val rawKey = if (idx >= 0) part.substring(0, idx) else part
      val decodedKey = runCatching { URLDecoder.decode(rawKey, "UTF-8") }.getOrNull() ?: continue
      if (decodedKey == name) {
        val rawValue = if (idx >= 0) part.substring(idx + 1) else ""
        return runCatching { URLDecoder.decode(rawValue, "UTF-8") }.getOrNull()
      }
    }
    return null
  }
}
