package expo.modules.fridaynative

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.os.Bundle
import expo.modules.core.interfaces.Package
import expo.modules.core.interfaces.ReactActivityLifecycleListener

class FridayNativePackage : Package {
  override fun createReactActivityLifecycleListeners(
    activityContext: Context?,
  ): List<ReactActivityLifecycleListener> {
    return listOf(FridayIntentLifecycleListener(activityContext?.applicationContext))
  }
}

internal class FridayIntentLifecycleListener(
  private val appContext: Context?,
) : ReactActivityLifecycleListener {
  @Volatile
  private var resolvedContext: Context? = appContext

  override fun onCreate(activity: Activity?, savedInstanceState: Bundle?) {
    val context = activity?.applicationContext ?: resolvedContext ?: return
    resolvedContext = context
    FridayIntentStore.recordIntent(context, activity?.intent)
  }

  override fun onNewIntent(intent: Intent?): Boolean {
    val context = resolvedContext ?: return false
    FridayIntentStore.recordIntent(context, intent)
    return false
  }
}
