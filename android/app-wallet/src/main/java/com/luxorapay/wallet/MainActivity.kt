package com.luxorapay.wallet

import android.os.Bundle
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.animation.Crossfade
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.luxorapay.core.*
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        val store = SecurePrefsStore(this, "luxora_wallet_prefs")
        val api = LuxoraApiClient(store)
        setContent {
            LuxoraWalletApp(store, api)
        }
    }
}

private enum class WalletTab(val icon: ImageVector) {
    DASHBOARD(Icons.Rounded.Dashboard),
    SEARCH(Icons.Rounded.Search),
    REQUESTS(Icons.Rounded.ReceiptLong),
    REPORTS(Icons.Rounded.Assessment),
    SETTINGS(Icons.Rounded.Settings),
}

@Composable
private fun LuxoraWalletApp(store: SecurePrefsStore, api: LuxoraApiClient) {
    var darkTheme by remember { mutableStateOf(store.darkTheme) }
    var lang by remember { mutableStateOf(store.language) }
    var showSplash by remember { mutableStateOf(true) }
    var isLoggedIn by remember { mutableStateOf(!store.token.isNullOrBlank()) }
    var mustChangePassword by remember { mutableStateOf(false) }

    CompositionLocalProvider(LocalLuxoraStrings provides stringsFor(lang)) {
        LuxoraPayTheme(
            darkTheme = darkTheme,
            accentPrimary = LuxoraSoftViolet,
            accentSecondary = LuxoraPurple,
            accentTertiary = LuxoraCyan,
        ) {
            when {
                showSplash -> LuxoraSplashScreen(
                    appTitle = "LUXORA WALLET",
                    subtitle = "Authorized Operator Console",
                    onFinished = { showSplash = false },
                )
                !isLoggedIn -> WalletLoginScreen(
                    store = store,
                    api = api,
                    onLoginSuccess = { forcePw ->
                        mustChangePassword = forcePw
                        isLoggedIn = true
                    },
                )
                mustChangePassword -> ForcePasswordChangeScreen(
                    api = api,
                    store = store,
                    endpoint = "/api/v1/wallet/auth/change-password",
                    roleLabel = "Wallet Operator",
                    onChanged = { mustChangePassword = false },
                    onLogout = { store.clearSession(); isLoggedIn = false; mustChangePassword = false },
                )
                else -> WalletMainShell(
                    store = store,
                    api = api,
                    lang = lang,
                    darkTheme = darkTheme,
                    onChangeLang = { lang = it; store.language = it },
                    onToggleTheme = { darkTheme = !darkTheme; store.darkTheme = darkTheme },
                    onLoggedOut = { store.clearSession(); isLoggedIn = false },
                )
            }
        }
    }
}

/**
 * STRICT WALLET LOGIN: Username + Password + Show/Hide Eye toggle ONLY.
 * NO email, NO Google, NO mobile, NO public registration, NO OTP.
 */
@Composable
private fun WalletLoginScreen(
    store: SecurePrefsStore,
    api: LuxoraApiClient,
    onLoginSuccess: (Boolean) -> Unit,
) {
    val s = LocalLuxoraStrings.current
    val glass = LocalLuxoraGlass.current
    val scope = rememberCoroutineScope()
    val ctx = LocalContext.current

    var username by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var serverUrl by remember { mutableStateOf(store.baseUrl) }
    var showServerCfg by remember { mutableStateOf(false) }
    var loading by remember { mutableStateOf(false) }
    var errorMsg by remember { mutableStateOf<String?>(null) }

    WaterGlassBackground {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .statusBarsPadding()
                .navigationBarsPadding()
                .verticalScroll(rememberScrollState())
                .padding(20.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.Center,
        ) {
            LuxoraBrandMark(size = 78.dp, primary = LuxoraSoftViolet, secondary = LuxoraCyan)
            Spacer(Modifier.height(14.dp))
            Text("LUXORA PAY WALLET", style = MaterialTheme.typography.headlineMedium, color = glass.textPrimary)
            Text("Operator Access Only • Username & Password", style = MaterialTheme.typography.labelMedium, color = glass.accentPrimary)
            Spacer(Modifier.height(20.dp))

            GlassCard(rgbBorder = true, modifier = Modifier.fillMaxWidth()) {
                GlassTextField(username, { username = it }, s.username, leadingIcon = Icons.Rounded.Badge)
                Spacer(Modifier.height(12.dp))
                GlassPasswordField(password, { password = it }, s.password, leadingIcon = Icons.Rounded.Lock)
                Spacer(Modifier.height(16.dp))
                ShinyGlassButton(
                    text = s.login,
                    loading = loading,
                    icon = Icons.Rounded.Security,
                    colors = listOf(LuxoraPurple, LuxoraElectricBlue),
                    modifier = Modifier.fillMaxWidth(),
                    onClick = {
                        loading = true; errorMsg = null
                        scope.launch {
                            val r = api.post(
                                "/api/v1/wallet/auth/login",
                                JSONObject().put("username", username.trim()).put("password", password),
                                includeAuth = false,
                            )
                            loading = false
                            if (r.ok) {
                                store.token = r.json.getString("token")
                                val forcePw = r.json.optJSONObject("operator")?.optBoolean("mustChangePassword") ?: false
                                onLoginSuccess(forcePw)
                            } else errorMsg = r.errorMessage
                        }
                    },
                )
                if (!errorMsg.isNullOrBlank()) {
                    Spacer(Modifier.height(10.dp))
                    Text(errorMsg!!, color = LuxoraRose, style = MaterialTheme.typography.bodyMedium, textAlign = TextAlign.Center, modifier = Modifier.fillMaxWidth())
                }
            }

            Spacer(Modifier.height(12.dp))
            Text(
                "No registration, email, Google, or OTP login is permitted in the Wallet Operator application.",
                style = MaterialTheme.typography.labelSmall,
                color = glass.textSecondary,
                textAlign = TextAlign.Center,
            )
            Spacer(Modifier.height(8.dp))
            TextButton(onClick = { showServerCfg = !showServerCfg }) {
                Text("${s.serverUrl}: ${store.baseUrl}", style = MaterialTheme.typography.labelSmall, color = glass.textSecondary)
            }
            if (showServerCfg) {
                GlassCard(modifier = Modifier.fillMaxWidth()) {
                    GlassTextField(serverUrl, { serverUrl = it }, s.serverUrl)
                    Spacer(Modifier.height(8.dp))
                    ShinyGlassButton(s.save, modifier = Modifier.fillMaxWidth(), onClick = {
                        store.baseUrl = serverUrl.trim()
                        showServerCfg = false
                        Toast.makeText(ctx, "Saved backend URL", Toast.LENGTH_SHORT).show()
                    })
                }
            }
        }
    }
}

@Composable
private fun ForcePasswordChangeScreen(
    api: LuxoraApiClient,
    store: SecurePrefsStore,
    endpoint: String,
    roleLabel: String,
    onChanged: () -> Unit,
    onLogout: () -> Unit,
) {
    val s = LocalLuxoraStrings.current
    val glass = LocalLuxoraGlass.current
    val scope = rememberCoroutineScope()
    var currentPw by remember { mutableStateOf("") }
    var newPw by remember { mutableStateOf("") }
    var loading by remember { mutableStateOf(false) }
    var msg by remember { mutableStateOf<String?>(null) }

    WaterGlassBackground {
        Column(
            modifier = Modifier.fillMaxSize().padding(20.dp),
            verticalArrangement = Arrangement.Center,
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            GlassCard(rgbBorder = true, modifier = Modifier.fillMaxWidth()) {
                Text("Security Setup Required", style = MaterialTheme.typography.headlineMedium, color = LuxoraAmber)
                Spacer(Modifier.height(6.dp))
                Text(
                    "As a new $roleLabel, you must replace your temporary setup password with a strong password (10+ chars, uppercase, lowercase, digit, symbol).",
                    style = MaterialTheme.typography.bodyMedium,
                    color = glass.textSecondary,
                )
                Spacer(Modifier.height(14.dp))
                GlassPasswordField(currentPw, { currentPw = it }, s.currentPassword, leadingIcon = Icons.Rounded.Lock)
                Spacer(Modifier.height(10.dp))
                GlassPasswordField(newPw, { newPw = it }, s.newPassword, leadingIcon = Icons.Rounded.LockReset)
                Spacer(Modifier.height(14.dp))
                ShinyGlassButton(
                    text = s.changePassword,
                    loading = loading,
                    modifier = Modifier.fillMaxWidth(),
                    onClick = {
                        loading = true; msg = null
                        scope.launch {
                            val r = api.post(endpoint, JSONObject().put("currentPassword", currentPw).put("newPassword", newPw))
                            loading = false
                            if (r.ok) {
                                r.json.optString("token").takeIf { it.isNotBlank() }?.let { store.token = it }
                                onChanged()
                            } else msg = r.errorMessage
                        }
                    },
                )
                TextButton(onClick = onLogout, modifier = Modifier.align(Alignment.CenterHorizontally)) {
                    Text(s.logout, color = glass.textSecondary)
                }
                if (!msg.isNullOrBlank()) Text(msg!!, color = LuxoraRose, style = MaterialTheme.typography.bodyMedium)
            }
        }
    }
}

@Composable
private fun WalletMainShell(
    store: SecurePrefsStore,
    api: LuxoraApiClient,
    lang: String,
    darkTheme: Boolean,
    onChangeLang: (String) -> Unit,
    onToggleTheme: () -> Unit,
    onLoggedOut: () -> Unit,
) {
    val s = LocalLuxoraStrings.current
    val glass = LocalLuxoraGlass.current
    val scope = rememberCoroutineScope()
    val ctx = LocalContext.current

    var tab by remember { mutableStateOf(WalletTab.DASHBOARD) }
    var dash by remember { mutableStateOf<JSONObject?>(null) }
    var deposits by remember { mutableStateOf(JSONArray()) }
    var withdrawals by remember { mutableStateOf(JSONArray()) }
    var refreshing by remember { mutableStateOf(false) }

    fun refreshAll() {
        refreshing = true
        scope.launch {
            val d = api.get("/api/v1/wallet/dashboard")
            if (d.statusCode == 401 || d.statusCode == 403) {
                onLoggedOut()
                return@launch
            }
            if (d.ok) dash = d.json
            api.get("/api/v1/wallet/requests/deposits").takeIf { it.ok }?.let { deposits = it.json.optJSONArray("items") ?: JSONArray() }
            api.get("/api/v1/wallet/requests/withdrawals").takeIf { it.ok }?.let { withdrawals = it.json.optJSONArray("items") ?: JSONArray() }
            refreshing = false
        }
    }

    LaunchedEffect(Unit) { refreshAll() }

    Scaffold(
        containerColor = Color.Transparent,
        bottomBar = {
            NavigationBar(containerColor = if (glass.isDark) Color(0xE60B0A1F) else Color(0xF0FFFFFF)) {
                val labels = mapOf(
                    WalletTab.DASHBOARD to s.home,
                    WalletTab.SEARCH to "UID",
                    WalletTab.REQUESTS to "Queue",
                    WalletTab.REPORTS to s.reports,
                    WalletTab.SETTINGS to s.settings,
                )
                WalletTab.entries.forEach { item ->
                    NavigationBarItem(
                        selected = tab == item,
                        onClick = { tab = item },
                        icon = { Icon(item.icon, contentDescription = labels[item]) },
                        label = { Text(labels[item] ?: "", maxLines = 1, style = MaterialTheme.typography.labelSmall) },
                    )
                }
            }
        },
    ) { innerPadding ->
        WaterGlassBackground(modifier = Modifier.padding(innerPadding)) {
            Column(modifier = Modifier.fillMaxSize()) {
                Row(
                    modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    LuxoraBrandMark(size = 38.dp, primary = LuxoraSoftViolet, secondary = LuxoraCyan)
                    Spacer(Modifier.width(10.dp))
                    Column(modifier = Modifier.weight(1f)) {
                        Text("LUXORA WALLET", style = MaterialTheme.typography.titleLarge, color = glass.textPrimary)
                        Text("WALLET_OPERATOR • Read-only Ledger", style = MaterialTheme.typography.labelSmall, color = glass.accentPrimary)
                    }
                    IconButton(onClick = { refreshAll() }) {
                        if (refreshing) CircularProgressIndicator(modifier = Modifier.size(18.dp), strokeWidth = 2.dp, color = glass.accentPrimary)
                        else Icon(Icons.Rounded.Refresh, contentDescription = s.refresh, tint = glass.accentPrimary)
                    }
                }

                Crossfade(targetState = tab, modifier = Modifier.weight(1f), label = "walletTab") { active ->
                    when (active) {
                        WalletTab.DASHBOARD -> {
                            val deps = dash?.optJSONObject("deposits")
                            val wds = dash?.optJSONObject("withdrawals")
                            val integrity = dash?.optJSONObject("ledgerIntegrity")
                            LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                                item {
                                    GlassCard(rgbBorder = true) {
                                        Text("Total Managed Wallet Balances", style = MaterialTheme.typography.labelMedium, color = glass.textSecondary)
                                        AnimatedInrBalance(dash?.optLong("totalManagedWalletBalancePaise") ?: 0L, fontSizeSp = 32)
                                        Spacer(Modifier.height(6.dp))
                                        val ok = integrity?.optBoolean("balanced") ?: true
                                        StatusBadge(if (ok) "LEDGER BALANCED" else "CHECK LEDGER")
                                    }
                                }
                                item {
                                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                        MetricTile("Total Deposits", formatInrFromPaise(deps?.optLong("totalApprovedPaise") ?: 0L), Modifier.weight(1f), LuxoraEmerald)
                                        MetricTile("Pending Deposits", formatInrFromPaise(deps?.optLong("pendingPaise") ?: 0L), Modifier.weight(1f), LuxoraAmber)
                                    }
                                }
                                item {
                                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                        MetricTile("Completed Payouts", formatInrFromPaise(wds?.optLong("completedPaise") ?: 0L), Modifier.weight(1f), LuxoraCyan)
                                        MetricTile("Pending Withdrawals", formatInrFromPaise(wds?.optLong("pendingPaise") ?: 0L), Modifier.weight(1f), LuxoraSoftViolet)
                                    }
                                }
                                item {
                                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                        MetricTile("Eligible Rewards", formatInrFromPaise(dash?.optLong("eligibleRewardsPaise") ?: 0L), Modifier.weight(1f), LuxoraGold)
                                        MetricTile("Daily Deposits", formatInrFromPaise(deps?.optLong("dailyApprovedPaise") ?: 0L), Modifier.weight(1f))
                                    }
                                }
                                item {
                                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                        MetricTile("Monthly Deposits", formatInrFromPaise(deps?.optLong("monthlyApprovedPaise") ?: 0L), Modifier.weight(1f))
                                        MetricTile("Monthly Payouts", formatInrFromPaise(wds?.optLong("monthlyCompletedPaise") ?: 0L), Modifier.weight(1f))
                                    }
                                }
                            }
                        }
                        WalletTab.SEARCH -> {
                            var uidQuery by remember { mutableStateOf("") }
                            var result by remember { mutableStateOf<JSONObject?>(null) }
                            var searchErr by remember { mutableStateOf<String?>(null) }
                            LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                                item {
                                    GlassCard(rgbBorder = true) {
                                        GlassTextField(uidQuery, { uidQuery = it.filter { ch -> ch.isDigit() }.take(10) }, s.searchByUid, leadingIcon = Icons.Rounded.Search, keyboardType = KeyboardType.Number)
                                        Spacer(Modifier.height(10.dp))
                                        ShinyGlassButton("Lookup User Account", modifier = Modifier.fillMaxWidth(), onClick = {
                                            searchErr = null
                                            scope.launch {
                                                val r = api.get("/api/v1/wallet/users/by-uid/${uidQuery.trim()}")
                                                if (r.ok) result = r.json else { result = null; searchErr = r.errorMessage }
                                            }
                                        })
                                        if (!searchErr.isNullOrBlank()) {
                                            Spacer(Modifier.height(8.dp))
                                            Text(searchErr!!, color = LuxoraRose, style = MaterialTheme.typography.bodyMedium)
                                        }
                                    }
                                }
                                result?.let { obj ->
                                    val u = obj.optJSONObject("user")
                                    val w = obj.optJSONObject("wallet")
                                    item {
                                        GlassCard {
                                            Row(verticalAlignment = Alignment.CenterVertically) {
                                                Column(modifier = Modifier.weight(1f)) {
                                                    Text(u?.optString("fullName").orEmpty(), style = MaterialTheme.typography.titleLarge, color = glass.textPrimary)
                                                    Text("UID: ${u?.optString("uid10").orEmpty()} • ${u?.optString("email").orEmpty()}", style = MaterialTheme.typography.labelSmall, color = glass.textSecondary)
                                                }
                                                StatusBadge(u?.optString("status").orEmpty())
                                            }
                                            Spacer(Modifier.height(10.dp))
                                            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                                MetricTile("Available", formatInrFromPaise(w?.optLong("availablePaise") ?: 0L), Modifier.weight(1f), LuxoraEmerald)
                                                MetricTile("Hold", formatInrFromPaise(w?.optLong("pendingWithdrawalHoldPaise") ?: 0L), Modifier.weight(1f), LuxoraAmber)
                                            }
                                        }
                                    }
                                    val uDeps = obj.optJSONArray("deposits") ?: JSONArray()
                                    if (uDeps.length() > 0) {
                                        item { Text("Deposit History (${uDeps.length()})", style = MaterialTheme.typography.titleMedium, color = glass.textPrimary) }
                                        items((0 until uDeps.length()).map { uDeps.getJSONObject(it) }) { d ->
                                            GlassCard(padding = PaddingValues(12.dp)) {
                                                Row(verticalAlignment = Alignment.CenterVertically) {
                                                    Column(modifier = Modifier.weight(1f)) {
                                                        Text("${d.optString("requestCode")} • ${formatInrFromPaise(d.optLong("amountPaise"))}", style = MaterialTheme.typography.labelLarge, color = glass.textPrimary)
                                                        Text("UTR: ${d.optString("utrReference").ifBlank { "-" }}", style = MaterialTheme.typography.labelSmall, color = glass.textSecondary)
                                                    }
                                                    StatusBadge(d.optString("status"))
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                        WalletTab.REQUESTS -> {
                            var showDeposits by remember { mutableStateOf(true) }
                            var noteTargetId by remember { mutableStateOf<String?>(null) }
                            var noteText by remember { mutableStateOf("") }
                            Column(modifier = Modifier.fillMaxSize()) {
                                Row(modifier = Modifier.padding(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                    FilterChip(selected = showDeposits, onClick = { showDeposits = true }, label = { Text("Deposits (${deposits.length()})") })
                                    FilterChip(selected = !showDeposits, onClick = { showDeposits = false }, label = { Text("Withdrawals (${withdrawals.length()})") })
                                }
                                if (noteTargetId != null) {
                                    GlassCard(rgbBorder = true, modifier = Modifier.padding(16.dp)) {
                                        GlassTextField(noteText, { noteText = it }, "Reconciliation Note (read-only audit)")
                                        Spacer(Modifier.height(8.dp))
                                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                            ShinyGlassButton("Save Note", modifier = Modifier.weight(1f), onClick = {
                                                scope.launch {
                                                    val r = api.post(
                                                        "/api/v1/wallet/requests/deposits/$noteTargetId/note",
                                                        JSONObject().put("note", noteText.trim()),
                                                    )
                                                    Toast.makeText(ctx, if (r.ok) "Note saved" else r.errorMessage, Toast.LENGTH_SHORT).show()
                                                    if (r.ok) { noteTargetId = null; noteText = ""; refreshAll() }
                                                }
                                            })
                                            GlassOutlinedButton(s.cancel, onClick = { noteTargetId = null })
                                        }
                                    }
                                }
                                LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                                    val arr = if (showDeposits) deposits else withdrawals
                                    items((0 until arr.length()).map { arr.getJSONObject(it) }) { item ->
                                        GlassCard(padding = PaddingValues(14.dp)) {
                                            Row(verticalAlignment = Alignment.CenterVertically) {
                                                Column(modifier = Modifier.weight(1f)) {
                                                    val amt = if (showDeposits) item.optLong("amountPaise") else item.optLong("grossAmountPaise")
                                                    Text("${item.optString("requestCode")} • ${formatInrFromPaise(amt)}", style = MaterialTheme.typography.titleMedium, color = glass.textPrimary)
                                                    Text("UID: ${item.optString("uid10")} • ${item.optString("userName")}", style = MaterialTheme.typography.labelSmall, color = glass.textSecondary)
                                                    val ref = if (showDeposits) item.optString("utrReference") else item.optString("payoutReference")
                                                    Text("Ref: ${ref.ifBlank { "-" }}", style = MaterialTheme.typography.labelSmall, color = glass.accentPrimary)
                                                }
                                                StatusBadge(item.optString("status"))
                                            }
                                            if (showDeposits) {
                                                TextButton(onClick = { noteTargetId = item.optString("id"); noteText = "" }) {
                                                    Text("Add Reconciliation Note", color = glass.accentPrimary)
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                        WalletTab.REPORTS -> {
                            var csvText by remember { mutableStateOf("") }
                            LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                                item {
                                    GlassCard(rgbBorder = true) {
                                        Text("Reconciliation CSV Report", style = MaterialTheme.typography.titleLarge, color = glass.textPrimary)
                                        Spacer(Modifier.height(6.dp))
                                        Text("Pulls immutable ledger-backed deposit & withdrawal aggregates.", style = MaterialTheme.typography.bodyMedium, color = glass.textSecondary)
                                        Spacer(Modifier.height(10.dp))
                                        ShinyGlassButton("Generate Report", icon = Icons.Rounded.Download, modifier = Modifier.fillMaxWidth(), onClick = {
                                            scope.launch {
                                                val r = api.get("/api/v1/wallet/reports/summary?format=csv")
                                                csvText = if (r.ok) r.rawText else (r.errorMessage ?: "Failed")
                                            }
                                        })
                                    }
                                }
                                if (csvText.isNotBlank()) {
                                    item {
                                        GlassCard {
                                            Text(csvText, style = MaterialTheme.typography.labelSmall, color = glass.accentPrimary)
                                        }
                                    }
                                }
                            }
                        }
                        WalletTab.SETTINGS -> {
                            var srvUrl by remember { mutableStateOf(store.baseUrl) }
                            var curPw by remember { mutableStateOf("") }
                            var nextPw by remember { mutableStateOf("") }
                            Column(modifier = Modifier.verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                                GlassCard {
                                    Text(s.language, style = MaterialTheme.typography.titleMedium, color = glass.textPrimary)
                                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                        FilterChip(selected = lang == "en", onClick = { onChangeLang("en") }, label = { Text("English") })
                                        FilterChip(selected = lang == "hi", onClick = { onChangeLang("hi") }, label = { Text("हिंदी") })
                                        FilterChip(selected = lang == "bn", onClick = { onChangeLang("bn") }, label = { Text("বাংলা") })
                                    }
                                }
                                GlassCard {
                                    Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                                        Text(if (darkTheme) s.darkMode else s.lightMode, style = MaterialTheme.typography.titleMedium, color = glass.textPrimary, modifier = Modifier.weight(1f))
                                        Switch(checked = darkTheme, onCheckedChange = { onToggleTheme() })
                                    }
                                }
                                GlassCard {
                                    Text(s.changePassword, style = MaterialTheme.typography.titleMedium, color = glass.textPrimary)
                                    Spacer(Modifier.height(8.dp))
                                    GlassPasswordField(curPw, { curPw = it }, s.currentPassword)
                                    Spacer(Modifier.height(8.dp))
                                    GlassPasswordField(nextPw, { nextPw = it }, s.newPassword)
                                    Spacer(Modifier.height(8.dp))
                                    ShinyGlassButton("Update Password", modifier = Modifier.fillMaxWidth(), onClick = {
                                        scope.launch {
                                            val r = api.post("/api/v1/wallet/auth/change-password", JSONObject().put("currentPassword", curPw).put("newPassword", nextPw))
                                            Toast.makeText(ctx, if (r.ok) "Password updated" else r.errorMessage, Toast.LENGTH_LONG).show()
                                            if (r.ok) { r.json.optString("token").takeIf { it.isNotBlank() }?.let { store.token = it }; curPw = ""; nextPw = "" }
                                        }
                                    })
                                }
                                GlassCard {
                                    GlassTextField(srvUrl, { srvUrl = it }, s.serverUrl)
                                    Spacer(Modifier.height(8.dp))
                                    ShinyGlassButton(s.save, modifier = Modifier.fillMaxWidth(), onClick = {
                                        store.baseUrl = srvUrl.trim(); Toast.makeText(ctx, "Saved backend URL", Toast.LENGTH_SHORT).show()
                                    })
                                }
                                ShinyGlassButton(s.logout, colors = listOf(LuxoraRose, Color(0xFF9F1239)), icon = Icons.Rounded.Logout, modifier = Modifier.fillMaxWidth(), onClick = {
                                    scope.launch { api.post("/api/v1/wallet/auth/logout"); onLoggedOut() }
                                })
                            }
                        }
                    }
                }
            }
        }
    }
}
