package se.tums.tms

import android.content.Context
import android.view.Gravity
import android.view.InputDevice
import android.view.KeyEvent
import android.widget.FrameLayout
import com.swordfish.libretrodroid.GLRetroView
import com.swordfish.radialgamepad.library.RadialGamePad
import com.swordfish.radialgamepad.library.config.ButtonConfig
import com.swordfish.radialgamepad.library.config.CrossConfig
import com.swordfish.radialgamepad.library.config.PrimaryDialConfig
import com.swordfish.radialgamepad.library.config.RadialGamePadConfig
import com.swordfish.radialgamepad.library.config.SecondaryDialConfig
import com.swordfish.radialgamepad.library.event.Event

// On-screen controls for playing without a controller (GameHost): two RadialGamePads in
// the bottom corners, laid out per console. Button ids are RetroPad keys for LibretroDroid; the
// D-pad, sticks and the N64's C-buttons come as directions.
//
// Sockets go round each pad counter-clockwise from the right: 3 is the top, 6 the left, 9 the
// bottom.
class TouchPads(
  context: Context,
  private val core: String,
  private val onMenu: () -> Unit,
) : FrameLayout(context) {
  companion object {
    const val MENU = 1000
    private const val DPAD = 0
    private const val LEFT_STICK = 1
    private const val C_BUTTONS = 2
    private const val RIGHT_STICK = 3

    // A controller other than the phone's own keys
    fun controllerConnected(): Boolean = InputDevice.getDeviceIds().any { id ->
      val device = InputDevice.getDevice(id) ?: return@any false
      val sources = device.sources
      !device.isVirtual &&
        (sources and InputDevice.SOURCE_GAMEPAD == InputDevice.SOURCE_GAMEPAD ||
          sources and InputDevice.SOURCE_JOYSTICK == InputDevice.SOURCE_JOYSTICK)
    }
  }

  var game: GLRetroView? = null
  private val left: RadialGamePad
  private val right: RadialGamePad

  init {
    val (leftConfig, rightConfig) = layouts(core)
    left = RadialGamePad(leftConfig, 8f, context)
    right = RadialGamePad(rightConfig, 8f, context)
    addView(left, LayoutParams(0, 0, Gravity.BOTTOM or Gravity.START))
    addView(right, LayoutParams(0, 0, Gravity.BOTTOM or Gravity.END))
  }

  fun events() = listOf(left.events(), right.events())

  fun handle(event: Event) {
    val view = game ?: return
    when (event) {
      is Event.Button -> when {
        event.id == MENU -> if (event.action == KeyEvent.ACTION_DOWN) onMenu()
        else -> view.sendKeyEvent(event.action, event.id, 0)
      }
      is Event.Direction -> {
        val source = when (event.id) {
          LEFT_STICK -> GLRetroView.MOTION_SOURCE_ANALOG_LEFT
          C_BUTTONS, RIGHT_STICK -> GLRetroView.MOTION_SOURCE_ANALOG_RIGHT
          else -> GLRetroView.MOTION_SOURCE_DPAD
        }
        view.sendMotionEvent(source, event.xAxis, event.yAxis, 0)
      }
    }
  }

  // Square pads in the corners: in landscape a third of the width at most (they sit beside the
  // picture); the DS (portrait, picture at the top) gets the space under its screens.
  override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
    super.onSizeChanged(w, h, oldw, oldh)
    val size = if (h > w) minOf(w / 2, maxOf(h - w * 3 / 2, h / 4)) else minOf(h * 6 / 10, w * 3 / 10)
    post {
      for (pad in listOf(left, right)) {
        pad.layoutParams = (pad.layoutParams as LayoutParams).apply { width = size; height = size }
      }
    }
  }

  private fun button(id: Int, label: String) = ButtonConfig(id = id, label = label)

  private fun single(index: Int, id: Int, label: String) =
    SecondaryDialConfig.SingleButton(index, 1f, 0f, button(id, label))

  private fun menu(index: Int) = single(index, MENU, "≡")

  private fun pad(primary: PrimaryDialConfig, vararg secondary: SecondaryDialConfig) =
    RadialGamePadConfig(sockets = 12, primaryDial = primary, secondaryDials = secondary.toList())

  private fun cross() = PrimaryDialConfig.Cross(CrossConfig(DPAD))

  private fun buttons(vararg dials: ButtonConfig, rotation: Float = 0f) =
    PrimaryDialConfig.PrimaryButtons(dials.toList(), rotationInDegrees = rotation)

  private fun layouts(core: String): Pair<RadialGamePadConfig, RadialGamePadConfig> {
    val a = button(KeyEvent.KEYCODE_BUTTON_A, "A")
    val b = button(KeyEvent.KEYCODE_BUTTON_B, "B")
    val x = button(KeyEvent.KEYCODE_BUTTON_X, "X")
    val y = button(KeyEvent.KEYCODE_BUTTON_Y, "Y")
    val select = { index: Int -> single(index, KeyEvent.KEYCODE_BUTTON_SELECT, "SELECT") }
    val start = { index: Int -> single(index, KeyEvent.KEYCODE_BUTTON_START, "START") }
    val l = { index: Int -> single(index, KeyEvent.KEYCODE_BUTTON_L1, "L") }
    val r = { index: Int -> single(index, KeyEvent.KEYCODE_BUTTON_R1, "R") }
    return when (core) {
      "gba" -> pad(cross(), l(3), select(10), menu(1)) to pad(buttons(a, b, rotation = 30f), r(3), start(8))
      "snes" -> pad(cross(), l(3), select(10), menu(1)) to pad(buttons(a, x, y, b), r(3), start(8))
      "nds" -> pad(cross(), l(3), select(10), menu(1)) to pad(buttons(a, x, y, b), r(3), start(8))
      // genesis_plus_gx: RetroPad Y, B, A are the Mega Drive's A, B, C; B, A the Master System's 1, 2
      "segaMD" -> pad(cross(), menu(1)) to pad(
        buttons(
          button(KeyEvent.KEYCODE_BUTTON_Y, "A"),
          button(KeyEvent.KEYCODE_BUTTON_B, "B"),
          button(KeyEvent.KEYCODE_BUTTON_A, "C"),
          rotation = 30f,
        ),
        start(8),
      )
      "segaMS", "segaGG" -> pad(cross(), menu(1)) to pad(
        buttons(button(KeyEvent.KEYCODE_BUTTON_B, "1"), button(KeyEvent.KEYCODE_BUTTON_A, "2"), rotation = 30f),
        start(8),
      )
      // mupen64plus: RetroPad B and Y are the N64's A and B, L2 is Z, the right stick the C-buttons
      "n64" -> pad(
        PrimaryDialConfig.Stick(LEFT_STICK),
        single(3, KeyEvent.KEYCODE_BUTTON_L1, "L"),
        single(10, KeyEvent.KEYCODE_BUTTON_L2, "Z"),
        menu(1),
      ) to pad(
        buttons(button(KeyEvent.KEYCODE_BUTTON_B, "A"), button(KeyEvent.KEYCODE_BUTTON_Y, "B"), rotation = 30f),
        // The C-buttons: a bigger cross over the A/B dial (a small one is too small)
        SecondaryDialConfig.Cross(3, 2, 1.6f, 0.1f, CrossConfig(C_BUTTONS, useDiagonals = false)),
        single(1, KeyEvent.KEYCODE_BUTTON_R1, "R"),
        start(8),
      )
      // PlayStation: circle, triangle, square, cross (RetroPad A, X, Y, B)
      "psx" -> pad(
        cross(),
        single(3, KeyEvent.KEYCODE_BUTTON_L1, "L1"),
        single(4, KeyEvent.KEYCODE_BUTTON_L2, "L2"),
        select(10),
        menu(1),
      ) to pad(
        buttons(
          button(KeyEvent.KEYCODE_BUTTON_A, "○"),
          button(KeyEvent.KEYCODE_BUTTON_X, "△"),
          button(KeyEvent.KEYCODE_BUTTON_Y, "□"),
          button(KeyEvent.KEYCODE_BUTTON_B, "✕"),
        ),
        single(3, KeyEvent.KEYCODE_BUTTON_R1, "R1"),
        single(2, KeyEvent.KEYCODE_BUTTON_R2, "R2"),
        start(8),
      )
      // PlayStation 2: the same, with both sticks under the pads (as Lemuroid's DualShock)
      "ps2" -> pad(
        cross(),
        single(3, KeyEvent.KEYCODE_BUTTON_L1, "L1"),
        single(4, KeyEvent.KEYCODE_BUTTON_L2, "L2"),
        select(10),
        menu(1),
        SecondaryDialConfig.Stick(8, 2, 2.2f, 0.1f, LEFT_STICK),
      ) to pad(
        buttons(
          button(KeyEvent.KEYCODE_BUTTON_A, "○"),
          button(KeyEvent.KEYCODE_BUTTON_X, "△"),
          button(KeyEvent.KEYCODE_BUTTON_Y, "□"),
          button(KeyEvent.KEYCODE_BUTTON_B, "✕"),
        ),
        single(3, KeyEvent.KEYCODE_BUTTON_R1, "R1"),
        single(2, KeyEvent.KEYCODE_BUTTON_R2, "R2"),
        start(5),
        SecondaryDialConfig.Stick(9, 2, 2.2f, 0.1f, RIGHT_STICK),
      )
      // Game Boy, Game Boy Color, NES
      else -> pad(cross(), select(10), menu(1)) to pad(buttons(a, b, rotation = 30f), start(8))
    }
  }
}
