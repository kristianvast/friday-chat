@file:SuppressLint("RestrictedApi")

package expo.modules.t3widgetexpiry

import android.annotation.SuppressLint
import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import androidx.compose.ui.unit.DpSize
import androidx.glance.Emittable
import androidx.glance.EmittableWithChildren
import androidx.glance.GlanceModifier
import androidx.glance.action.ActionModifier
import androidx.glance.appwidget.AppWidgetId
import androidx.glance.appwidget.SizeMode
import androidx.glance.appwidget.action.SendBroadcastIntentAction
import androidx.glance.appwidget.action.actionStartActivity
import expo.modules.widgets.ExpoWidgetsAppWidgetProvider
import io.github.expo.peek.emittables.PeekEmittableAppWidget
import kotlinx.coroutines.CoroutineName
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

private const val EXPO_WIDGETS_PREFERENCES = "expo.modules.widgets"
private const val TARGET_EXTRA = "expo.modules.widgets.extra.TARGET"
private val TARGET_LINK_PATTERN = Regex("^(?:__expo_widgets_target_\\d+_)?link:(.*)$")

open class DeepLinkWidgetProvider(
  widgetName: String,
) : ExpoWidgetsAppWidgetProvider(widgetName) {
  override val glanceAppWidget: PeekEmittableAppWidget =
    DeepLinkPeekWidget(super.glanceAppWidget)
}

internal class DeepLinkPeekWidget(
  private val delegate: PeekEmittableAppWidget,
) : PeekEmittableAppWidget() {
  override val sizeMode: SizeMode = delegate.sizeMode

  override fun provideRoot(
    context: Context,
    id: AppWidgetId,
    options: Bundle,
    size: DpSize,
  ): Emittable {
    val root = delegate.provideRoot(context, id, options, size)
    rewriteDeepLinkActions(context.applicationContext, root)
    return root
  }
}

internal object DeepLinkWidgetUpdater {
  private val updateMutex = Mutex()
  private val updateScope = CoroutineScope(
    Dispatchers.Default + SupervisorJob() + CoroutineName("t3.widget.DeepLinkUpdater"),
  )

  fun updateSnapshot(context: Context, name: String, propsJson: String) {
    val appContext = context.applicationContext
    appContext
      .getSharedPreferences(EXPO_WIDGETS_PREFERENCES, Context.MODE_PRIVATE)
      .edit()
      .putString("__expo_widgets_${name}_props", propsJson)
      .commit()
    refresh(appContext, name)
  }

  fun refresh(context: Context, name: String) {
    val appContext = context.applicationContext
    updateScope.launch {
      refreshNow(appContext, name)
    }
  }

  suspend fun refreshNow(context: Context, name: String) {
    val appContext = context.applicationContext
    val componentName = ComponentName(appContext.packageName, "${appContext.packageName}.${name}Provider")
    val ids = AppWidgetManager.getInstance(appContext).getAppWidgetIds(componentName)
    if (ids.isEmpty()) return
    updateMutex.withLock {
      val widget = DeepLinkWidgetProvider(name).glanceAppWidget
      for (appWidgetId in ids) {
        widget.refresh(appContext, AppWidgetId(appWidgetId))
      }
    }
  }
}

internal fun appSchemeForPackage(packageName: String): String = when {
  packageName.endsWith(".dev") -> "friday-dev"
  packageName.endsWith(".preview") -> "friday-preview"
  else -> "friday"
}

internal fun resolveDeepLinkUri(packageName: String, target: String): Uri? {
  val match = TARGET_LINK_PATTERN.matchEntire(target) ?: return null
  val raw = match.groupValues[1]
  val scheme = appSchemeForPackage(packageName)
  val url = when {
    raw.startsWith("friday://") ||
      raw.startsWith("friday-dev://") ||
      raw.startsWith("friday-preview://") ||
      raw.startsWith("exp+friday://") -> "$scheme://${raw.substringAfter("://")}"
    raw.startsWith("/") -> "$scheme://${raw.trimStart('/')}"
    else -> "$scheme://$raw"
  }
  return Uri.parse(url)
}

internal fun buildLaunchIntent(context: Context, uri: Uri): Intent {
  val launch = context.packageManager.getLaunchIntentForPackage(context.packageName)
  return Intent(Intent.ACTION_VIEW, uri).apply {
    if (launch?.component != null) {
      component = launch.component
    } else {
      setPackage(context.packageName)
    }
    addFlags(
      Intent.FLAG_ACTIVITY_NEW_TASK or
        Intent.FLAG_ACTIVITY_CLEAR_TOP or
        Intent.FLAG_ACTIVITY_SINGLE_TOP,
    )
  }
}

internal fun rewriteDeepLinkActions(context: Context, node: Emittable) {
  node.modifier = rewriteModifier(context, node.modifier)
  if (node is EmittableWithChildren) {
    for (child in node.children) {
      rewriteDeepLinkActions(context, child)
    }
  }
}

private fun rewriteModifier(context: Context, modifier: GlanceModifier): GlanceModifier {
  var rewritten = false
  val updated = modifier.foldIn<GlanceModifier>(GlanceModifier) { acc, element ->
    val replacement = (element as? ActionModifier)?.let { actionModifier ->
      val broadcast = actionModifier.action as? SendBroadcastIntentAction
      val target = broadcast?.intent?.getStringExtra(TARGET_EXTRA)
      val uri = target?.let { resolveDeepLinkUri(context.packageName, it) }
      if (uri != null) {
        rewritten = true
        ActionModifier(actionStartActivity(buildLaunchIntent(context, uri)), actionModifier.rippleOverride)
      } else {
        null
      }
    }
    acc.then(replacement ?: element)
  }
  return if (rewritten) updated else modifier
}
