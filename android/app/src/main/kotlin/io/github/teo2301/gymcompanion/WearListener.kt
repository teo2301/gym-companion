package io.github.teo2301.gymcompanion

import android.net.Uri
import com.google.android.gms.tasks.Tasks
import com.google.android.gms.wearable.DataClient
import com.google.android.gms.wearable.DataEvent
import com.google.android.gms.wearable.DataEventBuffer
import com.google.android.gms.wearable.DataMapItem
import com.google.android.gms.wearable.MessageEvent
import com.google.android.gms.wearable.Wearable
import com.google.android.gms.wearable.WearableListenerService
import java.util.concurrent.TimeUnit

/**
 * Receives the watch's actions (/gym/op/<id>) and nudges (/gym/nudge) even when the app is closed.
 *
 * Both callbacks run on a background thread and deliberately block until the queue is applied
 * (WatchSync.syncAndWait): while a callback is running the system keeps this process alive. Returning
 * straight away let Android freeze or kill the app before the invisible page had applied anything, so the
 * watch sat on "waiting" until the phone app was opened.
 */
class WearListener : WearableListenerService() {
    override fun onDataChanged(events: DataEventBuffer) {
        val link = WatchLink.get(this)
        var fresh = false
        for (e in events) {
            if (e.type != DataEvent.TYPE_CHANGED) continue
            val path = e.dataItem.uri.path ?: continue
            if (!path.startsWith("/gym/op/")) continue
            val json = try { DataMapItem.fromDataItem(e.dataItem).dataMap.getString("json") } catch (x: Exception) { null } ?: continue
            if (link.enqueue(json)) fresh = true
        }
        if (fresh) WatchSync.syncAndWait(applicationContext)
    }

    /** The watch still has unacknowledged actions: re-read all of them (replays are ignored by op id) and sync. */
    override fun onMessageReceived(event: MessageEvent) {
        if (event.path != "/gym/nudge") return
        val link = WatchLink.get(this)
        try {
            val uri = Uri.Builder().scheme("wear").path("/gym/op/").build()
            val buf = Tasks.await(Wearable.getDataClient(this).getDataItems(uri, DataClient.FILTER_PREFIX), 10, TimeUnit.SECONDS)
            try {
                for (item in buf) {
                    val json = try { DataMapItem.fromDataItem(item).dataMap.getString("json") } catch (x: Exception) { null } ?: continue
                    link.enqueue(json)
                }
            } finally { buf.release() }
        } catch (e: Exception) { /* fall through: still apply whatever is already queued */ }
        if (link.pending() > 0) WatchSync.syncAndWait(applicationContext)
    }
}
