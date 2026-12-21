package se.tums.tms

import android.app.Activity
import app.tauri.annotation.Command
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import org.json.JSONObject

// window.tmsApp.games for the play page, through lib.rs (which checks which page is calling).
// The work is in GameHost.
@TauriPlugin
class GamesPlugin(private val activity: Activity) : Plugin(activity) {
  private val host get() = (activity as MainActivity).games()

  @Command
  fun canPlay(invoke: Invoke) {
    val core = invoke.getArgs().getString("core", "") ?: ""
    invoke.resolve(JSObject().put("value", host.canPlay(core)))
  }

  @Command
  fun play(invoke: Invoke) {
    try {
      val options = JSONObject(invoke.getArgs().getJSObject("options")?.toString() ?: "{}")
      invoke.resolve(JSObject().put("session", host.play(options)))
    } catch (e: Exception) {
      invoke.reject(e.message ?: "The game couldn't start")
    }
  }

  // The games that play without the network (their file and emulator are on the phone)
  @Command
  fun offline(invoke: Invoke) {
    try {
      invoke.resolve(JSObject().put("games", host.offline()))
    } catch (e: Exception) {
      invoke.reject(e.message ?: "Couldn't list the games")
    }
  }

  @Command
  fun stop(invoke: Invoke) {
    host.stop()
    invoke.resolve()
  }

  @Command
  fun menu(invoke: Invoke) {
    host.menu(invoke.getArgs().getBoolean("open", false))
    invoke.resolve()
  }

  @Command
  fun command(invoke: Invoke) {
    host.command(invoke.getArgs().getString("name", "") ?: "") { error ->
      if (error == null) invoke.resolve() else invoke.reject(error)
    }
  }

  // --- Save states (GameHost: slots on TMS, sent and fetched by the app) ---

  @Command
  fun emulatorId(invoke: Invoke) {
    invoke.resolve(JSObject().put("value", host.emulatorId(invoke.getArgs().getString("core", "") ?: "")))
  }

  @Command
  fun stateSave(invoke: Invoke) {
    host.stateSave(JSONObject(invoke.getArgs().getJSObject("options")?.toString() ?: "{}")) { answer, error ->
      if (answer != null) invoke.resolve(JSObject(answer.toString())) else invoke.reject(error ?: "The game couldn't be saved")
    }
  }

  @Command
  fun stateLoad(invoke: Invoke) {
    host.stateLoad(JSONObject(invoke.getArgs().getJSObject("options")?.toString() ?: "{}")) { error ->
      if (error == null) invoke.resolve() else invoke.reject(error)
    }
  }

  // --- Games kept on the phone (GameHost: download, list, remove, atHome) ---

  // Off the calling thread: these read and delete files, and remove waits for a download to stop
  private fun chore(invoke: Invoke, failed: String, work: () -> JSObject?) {
    host.chore {
      try {
        val answer = work()
        if (answer == null) invoke.resolve() else invoke.resolve(answer)
      } catch (e: Exception) {
        invoke.reject(e.message ?: failed)
      }
    }
  }

  @Command
  fun download(invoke: Invoke) = chore(invoke, "The game couldn't be downloaded") {
    host.download(JSONObject(invoke.getArgs().getJSObject("options")?.toString() ?: "{}"))
    null
  }

  @Command
  fun list(invoke: Invoke) = chore(invoke, "Couldn't list the games") {
    JSObject().put("games", host.list())
  }

  @Command
  fun remove(invoke: Invoke) = chore(invoke, "Couldn't remove the game") {
    host.remove(invoke.getArgs().getString("fileId", "") ?: "")
    null
  }

  // Connected to TMS (lib.rs, not the page)
  @Command
  fun atHome(invoke: Invoke) = chore(invoke, "Couldn't tidy the games") {
    host.atHome(invoke.getArgs().getString("server", "")?.ifEmpty { null })
    null
  }
}
