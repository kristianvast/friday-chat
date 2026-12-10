@file:SuppressLint("RestrictedApi")

package expo.modules.t3widgetexpiry

import android.annotation.SuppressLint
import android.content.Intent
import androidx.glance.GlanceModifier
import androidx.glance.action.ActionModifier
import androidx.glance.action.clickable
import androidx.glance.appwidget.action.SendBroadcastIntentAction
import androidx.glance.appwidget.action.StartActivityIntentAction
import androidx.glance.appwidget.action.actionSendBroadcast
import androidx.glance.layout.EmittableBox
import androidx.glance.layout.EmittableRow
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [24, 36], manifest = Config.NONE)
class DeepLinkWidgetProviderTest {
  @Test
  fun resolvesSchemesPerPackageVariant() {
    assertEquals("friday", appSchemeForPackage("com.kristianvastveit.friday"))
    assertEquals("friday-preview", appSchemeForPackage("com.kristianvastveit.friday.preview"))
    assertEquals("friday-dev", appSchemeForPackage("com.kristianvastveit.friday.dev"))
  }

  @Test
  fun resolvesDeepLinkTargetsForAllWidgets() {
    assertEquals(
      "friday-preview://settings/usage?tab=limits",
      resolveDeepLinkUri(
        "com.kristianvastveit.friday.preview",
        "__expo_widgets_target_0_link:friday://settings/usage?tab=limits",
      )?.toString(),
    )
    assertEquals(
      "friday://threads/env-1/thread-1",
      resolveDeepLinkUri(
        "com.kristianvastveit.friday",
        "__expo_widgets_target_0_link:threads/env-1/thread-1",
      )?.toString(),
    )
    assertEquals(
      "friday-dev://",
      resolveDeepLinkUri(
        "com.kristianvastveit.friday.dev",
        "__expo_widgets_target_0_link:",
      )?.toString(),
    )
    assertEquals(
      "friday://context?tab=today",
      resolveDeepLinkUri(
        "com.kristianvastveit.friday",
        "__expo_widgets_target_0_link:context?tab=today",
      )?.toString(),
    )
    assertEquals(
      "friday://ask",
      resolveDeepLinkUri(
        "com.kristianvastveit.friday",
        "__expo_widgets_target_1_link:ask",
      )?.toString(),
    )
    assertEquals(
      "friday-dev://settings/usage?tab=limits",
      resolveDeepLinkUri(
        "com.kristianvastveit.friday.dev",
        "__expo_widgets_target_0_link:exp+friday://settings/usage?tab=limits",
      )?.toString(),
    )
    assertNull(resolveDeepLinkUri("com.kristianvastveit.friday", "__expo_widgets_target_0"))
  }

  @Test
  fun rewritesLinkButtonsToDistinctStartActivityIntents() {
    val context = RuntimeEnvironment.getApplication()
    val todayButton = EmittableBox().apply {
      modifier = GlanceModifier.clickable(
        actionSendBroadcast(
          Intent("expo.modules.widgets.ACTION_WIDGET_INTERACTION")
            .putExtra("expo.modules.widgets.extra.TARGET", "__expo_widgets_target_0_link:context?tab=today"),
        ),
      )
    }
    val askButton = EmittableBox().apply {
      modifier = GlanceModifier.clickable(
        actionSendBroadcast(
          Intent("expo.modules.widgets.ACTION_WIDGET_INTERACTION")
            .putExtra("expo.modules.widgets.extra.TARGET", "__expo_widgets_target_1_link:ask"),
        ),
      )
    }
    val plainButton = EmittableBox().apply {
      modifier = GlanceModifier.clickable(
        actionSendBroadcast(
          Intent("expo.modules.widgets.ACTION_WIDGET_INTERACTION")
            .putExtra("expo.modules.widgets.extra.TARGET", "__expo_widgets_target_2"),
        ),
      )
    }
    val root = EmittableRow().apply {
      children += listOf(todayButton, askButton, plainButton)
    }

    rewriteDeepLinkActions(context, root)

    val todayAction = actionOf(todayButton.modifier) as StartActivityIntentAction
    val askAction = actionOf(askButton.modifier) as StartActivityIntentAction
    val plainAction = actionOf(plainButton.modifier)

    assertEquals(Intent.ACTION_VIEW, todayAction.intent.action)
    assertEquals("friday://context?tab=today", todayAction.intent.dataString)
    assertEquals(Intent.ACTION_VIEW, askAction.intent.action)
    assertEquals("friday://ask", askAction.intent.dataString)
    assertFalse(todayAction.intent.filterEquals(askAction.intent))
    assertTrue((todayAction.intent.flags and Intent.FLAG_ACTIVITY_NEW_TASK) != 0)
    assertTrue(plainAction is SendBroadcastIntentAction)
  }

  private fun actionOf(modifier: GlanceModifier) =
    modifier.foldIn<androidx.glance.action.Action?>(null) { acc, element ->
      (element as? ActionModifier)?.action ?: acc
    }
}
