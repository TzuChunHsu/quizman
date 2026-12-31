package org.codegi.quicksound

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioManager
import android.media.SoundPool
import android.net.Uri
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.concurrent.ConcurrentHashMap

/**
 * Short game sounds on Android. SoundPool keeps every sound decoded in memory and mixes it into a track that is
 * already running, so a tap is heard at once. A media player has to start its own track for every play.
 */
class QuickSoundModule : Module() {
  private var pool: SoundPool? = null
  private val loading = ConcurrentHashMap<Int, Promise>()
  // a sound can finish loading before load() has returned its id
  private val finished = ConcurrentHashMap<Int, Boolean>()

  private val audioManager: AudioManager?
    get() = appContext.reactContext?.getSystemService(Context.AUDIO_SERVICE) as? AudioManager

  @Synchronized
  private fun pool(): SoundPool = pool ?: SoundPool.Builder()
    .setMaxStreams(MAX_STREAMS)
    .setAudioAttributes(
      AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_GAME)
        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
        .build()
    )
    .build()
    .also { created ->
      created.setOnLoadCompleteListener { _, id, status -> settle(id, status == 0) }
      pool = created
    }

  @Synchronized
  private fun settle(id: Int, loaded: Boolean) {
    val promise = loading.remove(id)
    if (promise == null) finished[id] = loaded else answer(promise, id, loaded)
  }

  @Synchronized
  private fun expect(id: Int, promise: Promise) {
    val loaded = finished.remove(id)
    if (loaded == null) loading[id] = promise else answer(promise, id, loaded)
  }

  private fun answer(promise: Promise, id: Int, loaded: Boolean) {
    if (loaded) promise.resolve(id) else promise.reject(SoundNotLoadedException())
  }

  override fun definition() = ModuleDefinition {
    Name("QuickSound")

    /** Decodes a file:// sound and answers with the id to play it by. */
    AsyncFunction("load") { uri: String, promise: Promise ->
      val path = Uri.parse(uri).path
      val id = if (path == null) 0 else pool().load(path, 1)
      if (id == 0) promise.reject(SoundNotLoadedException()) else expect(id, promise)
    }

    /** Plays a loaded sound now. A phone on silent or vibrate stays quiet, like the rest of the game's audio. */
    Function("play") { id: Int, volume: Double ->
      if (audioManager?.ringerMode != AudioManager.RINGER_MODE_NORMAL) return@Function false
      val v = volume.coerceIn(0.0, 1.0).toFloat()
      pool?.play(id, v, v, 1, 0, 1f)?.let { it != 0 } ?: false
    }

    OnActivityEntersBackground {
      pool?.autoPause()
    }

    OnDestroy {
      synchronized(this@QuickSoundModule) {
        pool?.release()
        pool = null
        loading.clear()
        finished.clear()
      }
    }
  }

  private companion object {
    const val MAX_STREAMS = 8
  }
}

private class SoundNotLoadedException : CodedException("The sound could not be loaded")
