package com.anyvdo.anyvdo

import android.app.*
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Environment
import android.os.IBinder
import android.provider.MediaStore
import android.webkit.MimeTypeMap
import com.yausername.youtubedl_android.YoutubeDL
import com.yausername.youtubedl_android.YoutubeDLRequest
import com.yausername.ffmpeg.FFmpeg
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicInteger

object JobStore {
    private fun prefs(c: Context) = c.getSharedPreferences("anyvdo-jobs", Context.MODE_PRIVATE)
    @Synchronized fun update(c: Context, id: String, values: Map<String, Any>) {
        val data = JSONObject(prefs(c).getString("jobs", "{}") ?: "{}")
        val job = data.optJSONObject(id) ?: JSONObject().put("id", id).put("createdAt", System.currentTimeMillis())
        values.forEach { (key, value) -> job.put(key, value) }
        data.put(id, job)
        prefs(c).edit().putString("jobs", data.toString()).commit()
    }
    @Synchronized fun list(c: Context): List<Map<String, Any?>> {
        val data = JSONObject(prefs(c).getString("jobs", "{}") ?: "{}")
        return data.keys().asSequence().map { key ->
            val job = data.getJSONObject(key)
            if (job.optString("status") in listOf("queued", "downloading") && !DownloadService.running.contains(key)) {
                job.put("status", "interrupted").put("phase", "งานหยุดเมื่อแอปถูกปิด")
            }
            job.keys().asSequence().associateWith { if (job.isNull(it)) null else job.get(it) }
        }.sortedByDescending { (it["createdAt"] as? Number)?.toLong() ?: 0 }.toList()
    }
}

class DownloadService : Service() {
    private val executor = Executors.newSingleThreadExecutor()
    private val pending = AtomicInteger(0)
    override fun onBind(intent: Intent?): IBinder? = null
    private fun notification(text: String) = Notification.Builder(this, "downloads")
        .setContentTitle("AnyVDO").setContentText(text)
        .setSmallIcon(android.R.drawable.stat_sys_download).setOngoing(true).build()
    override fun onCreate() {
        super.onCreate()
        getSystemService(NotificationManager::class.java).createNotificationChannel(NotificationChannel("downloads", "Video downloads", NotificationManager.IMPORTANCE_LOW))
    }
    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent == null) { stopSelf(); return START_NOT_STICKY }
        startForeground(1, notification("กำลังดาวน์โหลดวิดีโอ"))
        val id = intent.getStringExtra("id") ?: return START_NOT_STICKY
        running.add(id); pending.incrementAndGet()
        JobStore.update(this, id, mapOf("title" to (intent.getStringExtra("title") ?: "Video"), "status" to "queued", "phase" to "รอคิว", "percent" to 0))
        executor.execute {
            val directory = File(filesDir, "downloads/$id")
            try {
                check(!cancelled.contains(id)) { "ยกเลิกแล้ว" }
                directory.mkdirs()
                YoutubeDL.getInstance().init(this)
                FFmpeg.getInstance().init(this)
                val url = MainActivity.checkedUrl(intent.getStringExtra("url"))
                val quality = intent.getStringExtra("quality") ?: "best"
                val cap = if (quality == "best") "" else "[height<=$quality]"
                val request = YoutubeDLRequest(url)
                request.addOption("--ignore-config")
                request.addOption("--no-playlist")
                request.addOption("--socket-timeout", "20")
                request.addOption("--retries", "3")
                request.addOption("-f", "bv*$cap+ba/b$cap")
                request.addOption("--merge-output-format", "mp4/mkv")
                request.addOption("-o", File(directory, "video.%(ext)s").absolutePath)
                JobStore.update(this, id, mapOf("status" to "downloading", "phase" to "กำลังดาวน์โหลด"))
                var lastUpdate = 0L
                check(!cancelled.contains(id)) { "ยกเลิกแล้ว" }
                YoutubeDL.getInstance().execute(request, id) { progress, _, _ ->
                    if (cancelled.contains(id)) runCatching { YoutubeDL.getInstance().destroyProcessById(id) }
                    if (System.currentTimeMillis() - lastUpdate > 500) {
                        lastUpdate = System.currentTimeMillis()
                        JobStore.update(this, id, mapOf("percent" to progress.coerceIn(0f, 99f).toDouble()))
                    }
                }
                check(!cancelled.contains(id)) { "ยกเลิกแล้ว" }
                val file = directory.listFiles()?.firstOrNull { it.extension.lowercase() in listOf("mp4", "mkv", "webm", "mov", "m4v") } ?: error("ไม่พบไฟล์วิดีโอ")
                JobStore.update(this, id, mapOf("phase" to "กำลังบันทึกลงแกลเลอรี"))
                val uri = publish(file, id, intent.getStringExtra("title") ?: "Video")
                if (cancelled.contains(id)) { contentResolver.delete(uri, null, null); error("ยกเลิกแล้ว") }
                JobStore.update(this, id, mapOf("status" to "completed", "phase" to "เสร็จแล้ว", "percent" to 100, "uri" to uri.toString()))
            } catch (e: Exception) {
                val cancelledJob = cancelled.contains(id)
                JobStore.update(this, id, mapOf("status" to if (cancelledJob) "cancelled" else "failed", "phase" to if (cancelledJob) "ยกเลิกแล้ว" else "ไม่สำเร็จ", "error" to (e.message ?: "Download failed").takeLast(3000)))
            } finally {
                directory.deleteRecursively()
                cancelled.remove(id); running.remove(id)
                if (pending.decrementAndGet() == 0) {
                    stopForeground(STOP_FOREGROUND_REMOVE)
                    stopSelfResult(startId)
                }
            }
        }
        return START_NOT_STICKY
    }
    private fun publish(file: File, id: String, title: String): Uri {
        val name = title.replace(Regex("[^\\p{L}\\p{N} _-]"), "_").take(100).ifBlank { "Video" }
        val values = ContentValues().apply {
            put(MediaStore.Video.Media.DISPLAY_NAME, "$name-${id.take(8)}.${file.extension}")
            put(MediaStore.Video.Media.MIME_TYPE, MimeTypeMap.getSingleton().getMimeTypeFromExtension(file.extension) ?: "video/mp4")
            put(MediaStore.Video.Media.RELATIVE_PATH, Environment.DIRECTORY_MOVIES + "/AnyVDO")
            put(MediaStore.Video.Media.IS_PENDING, 1)
        }
        val uri = contentResolver.insert(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, values) ?: error("สร้างไฟล์ไม่สำเร็จ")
        try {
            val output = contentResolver.openOutputStream(uri) ?: error("เปิดไฟล์ไม่ได้")
            output.use { stream -> file.inputStream().use { input -> input.copyTo(stream) } }
            contentResolver.update(uri, ContentValues().apply { put(MediaStore.Video.Media.IS_PENDING, 0) }, null, null)
            return uri
        } catch (e: Exception) { contentResolver.delete(uri, null, null); throw e }
    }
    override fun onDestroy() { running.forEach { cancel(this, it) }; executor.shutdown(); super.onDestroy() }
    companion object {
        val running: MutableSet<String> = ConcurrentHashMap.newKeySet()
        private val cancelled: MutableSet<String> = ConcurrentHashMap.newKeySet()
        fun cancel(c: Context, id: String) {
            if (running.contains(id)) {
                cancelled.add(id)
                runCatching { YoutubeDL.getInstance().destroyProcessById(id) }
                JobStore.update(c, id, mapOf("phase" to "กำลังยกเลิก"))
            }
        }
    }
}
