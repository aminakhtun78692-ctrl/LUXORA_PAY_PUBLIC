package com.luxorapay.core

import android.content.Context
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.util.concurrent.TimeUnit

data class ApiResponse(
    val ok: Boolean,
    val statusCode: Int,
    val json: JSONObject,
    val rawText: String = "",
    val errorMessage: String? = null,
)

class SecurePrefsStore(context: Context, prefsName: String) {
    private val prefs = context.getSharedPreferences(prefsName, Context.MODE_PRIVATE)

    var baseUrl: String
        get() = prefs.getString("base_url", "http://10.0.2.2:8080")?.trimEnd('/') ?: "http://10.0.2.2:8080"
        set(value) = prefs.edit().putString("base_url", value.trimEnd('/')).apply()

    var token: String?
        get() = prefs.getString("auth_token", null)
        set(value) = prefs.edit().putString("auth_token", value).apply()

    var language: String
        get() = prefs.getString("app_lang", "en") ?: "en"
        set(value) = prefs.edit().putString("app_lang", value).apply()

    var darkTheme: Boolean
        get() = prefs.getBoolean("dark_theme", true)
        set(value) = prefs.edit().putBoolean("dark_theme", value).apply()

    fun clearSession() {
        prefs.edit().remove("auth_token").apply()
    }
}

class LuxoraApiClient(private val store: SecurePrefsStore) {
    private val jsonMedia = "application/json; charset=utf-8".toMediaType()
    private val http = OkHttpClient.Builder()
        .connectTimeout(12, TimeUnit.SECONDS)
        .readTimeout(20, TimeUnit.SECONDS)
        .writeTimeout(20, TimeUnit.SECONDS)
        .build()

    suspend fun request(
        method: String,
        path: String,
        body: JSONObject? = null,
        includeAuth: Boolean = true,
    ): ApiResponse = withContext(Dispatchers.IO) {
        try {
            val url = "${store.baseUrl}$path"
            val builder = Request.Builder().url(url)
            if (includeAuth) {
                store.token?.let { builder.addHeader("Authorization", "Bearer $it") }
            }
            val reqBody = body?.toString()?.toRequestBody(jsonMedia)
            when (method.uppercase()) {
                "GET" -> builder.get()
                "POST" -> builder.post(reqBody ?: "{}".toRequestBody(jsonMedia))
                "PATCH" -> builder.patch(reqBody ?: "{}".toRequestBody(jsonMedia))
                "DELETE" -> if (reqBody != null) builder.delete(reqBody) else builder.delete()
                else -> builder.method(method, reqBody)
            }
            http.newCall(builder.build()).execute().use { resp ->
                val raw = resp.body?.string().orEmpty()
                val json = try {
                    if (raw.trim().startsWith("{")) JSONObject(raw) else JSONObject().put("raw", raw)
                } catch (_: Exception) {
                    JSONObject().put("raw", raw)
                }
                val errMsg = if (!resp.isSuccessful) {
                    json.optString("message").ifBlank { json.optString("error").ifBlank { "HTTP ${resp.code}" } }
                } else null
                ApiResponse(
                    ok = resp.isSuccessful,
                    statusCode = resp.code,
                    json = json,
                    rawText = raw,
                    errorMessage = errMsg,
                )
            }
        } catch (e: Exception) {
            ApiResponse(
                ok = false,
                statusCode = 0,
                json = JSONObject(),
                errorMessage = "Network error: ${e.message ?: "Unable to reach LUXORA PAY backend"}",
            )
        }
    }

    suspend fun get(path: String, includeAuth: Boolean = true) = request("GET", path, null, includeAuth)
    suspend fun post(path: String, body: JSONObject = JSONObject(), includeAuth: Boolean = true) =
        request("POST", path, body, includeAuth)
    suspend fun patch(path: String, body: JSONObject = JSONObject(), includeAuth: Boolean = true) =
        request("PATCH", path, body, includeAuth)
    suspend fun delete(path: String, includeAuth: Boolean = true) = request("DELETE", path, null, includeAuth)
}
