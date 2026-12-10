package expo.modules.fridaynative

import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.content.pm.ApplicationInfo

internal object FridaySharedStore {
  private val debugKeys = setOf("idToken", "gatewayURL", "contextURL")
  private const val refreshTokenKey = "friday.cloud.refreshToken.shared"

  fun appGroup(context: Context): SharedPreferences =
    context.getSharedPreferences("group.${context.packageName}", Context.MODE_PRIVATE)

  private fun debugPreferences(context: Context): SharedPreferences =
    context.getSharedPreferences("friday.debug", Context.MODE_PRIVATE)

  private fun credentials(context: Context): SharedPreferences =
    context.getSharedPreferences("friday.sharedCredentials", Context.MODE_PRIVATE)

  private fun isDebuggable(context: Context): Boolean =
    (context.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) != 0

  private fun directOverride(context: Context, intent: Intent?, key: String): String? =
    intent?.getStringExtra(key)?.takeIf(String::isNotEmpty)
      ?: debugPreferences(context).getString(key, null)?.takeIf(String::isNotEmpty)

  fun launchArg(context: Context, intent: Intent?, key: String): String? {
    if (!isDebuggable(context)) return null
    return directOverride(context, intent, key)
      ?: if (key in debugKeys) appGroup(context).getString(key, null)?.takeIf(String::isNotEmpty) else null
  }

  fun mirrorDebugOverrides(context: Context, intent: Intent?) {
    if (!isDebuggable(context)) return
    val editor = appGroup(context).edit()
    for (key in debugKeys) {
      directOverride(context, intent, key)?.let { editor.putString(key, it) }
    }
    editor.apply()
  }

  fun setSharedRefreshToken(context: Context, token: String?) {
    val editor = credentials(context).edit()
    if (token.isNullOrEmpty()) {
      editor.remove(refreshTokenKey)
    } else {
      editor.putString(refreshTokenKey, token)
    }
    editor.apply()
  }

  fun writeAppGroupValue(context: Context, key: String, value: String?) {
    val editor = appGroup(context).edit()
    if (value == null) {
      editor.remove(key)
    } else {
      editor.putString(key, value)
    }
    editor.apply()
  }

  fun readAppGroupValue(context: Context, key: String): String? =
    appGroup(context).getString(key, null)
}
