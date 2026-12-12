package com.anyvdo.anyvdo

import android.content.Intent
import android.net.Uri
import android.os.Handler
import android.os.Looper
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel
import com.yausername.youtubedl_android.YoutubeDL
import com.yausername.youtubedl_android.YoutubeDLRequest
import com.yausername.ffmpeg.FFmpeg
import org.json.JSONObject
import java.util.UUID
import java.util.concurrent.Executors

class MainActivity : FlutterActivity() {
    private val worker = Executors.newSingleThreadExecutor()
    private val main = Handler(Looper.getMainLooper())
    private var shared: String? = null

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        shared = intent.getStringExtra(Intent.EXTRA_TEXT)
    }

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        shared = intent?.getStringExtra(Intent.EXTRA_TEXT)
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "com.anyvdo/downloads").setMethodCallHandler { call, result ->
            try {
                when (call.method) {
                    "sharedUrl" -> { val text = shared; shared = null; result.success(text) }
                    "jobs" -> result.success(JobStore.list(this))
                    "cancel" -> { DownloadService.cancel(this, call.argument<String>("id") ?: ""); result.success(null) }
                    "inspect" -> {
                        val url = checkedUrl(call.argument<String>("url"))
                        worker.execute {
                            try {
                                YoutubeDL.getInstance().init(applicationContext)
                                FFmpeg.getInstance().init(applicationContext)
                                val request = YoutubeDLRequest(url)
                                request.addOption("--ignore-config")
                                request.addOption("--no-playlist")
                                request.addOption("--socket-timeout", "20")
                                request.addOption("--dump-single-json")
                                request.addOption("--skip-download")
                                val info = JSONObject(YoutubeDL.getInstance().execute(request).out)
                                check(!info.optBoolean("is_live")) { "รุ่นนี้ยังไม่รองรับไลฟ์" }
                                check(!info.optBoolean("has_drm")) { "วิดีโอมี DRM" }
                                check(!info.has("entries")) { "กรุณาใช้ลิงก์วิดีโอหนึ่งรายการ" }
                                val data = mapOf("url" to url, "title" to info.optString("title", "Video"))
                                main.post { result.success(data) }
                            } catch (e: Exception) { main.post { result.error("INSPECT", e.message, null) } }
                        }
                    }
                    "download" -> {
                        val url = checkedUrl(call.argument<String>("url"))
                        val quality = call.argument<String>("quality") ?: "best"
                        check(quality in listOf("best", "480", "720", "1080")) { "คุณภาพไม่ถูกต้อง" }
                        val intent = Intent(this, DownloadService::class.java)
                            .putExtra("id", UUID.randomUUID().toString()).putExtra("url", url)
                            .putExtra("title", call.argument<String>("title") ?: "Video").putExtra("quality", quality)
                        startForegroundService(intent)
                        result.success(null)
                    }
                    else -> result.notImplemented()
                }
            } catch (e: Exception) { result.error("ANYVDO", e.message, null) }
        }
    }

    companion object {
        fun checkedUrl(value: String?): String {
            val url = value?.trim() ?: error("ไม่มีลิงก์")
            val parsed = Uri.parse(url)
            require(url.length <= 8192 && parsed.scheme in listOf("https", "http") && !parsed.host.isNullOrBlank() && parsed.userInfo == null) { "ลิงก์ HTTP/HTTPS ไม่ถูกต้อง" }
            return url
        }
    }
}
