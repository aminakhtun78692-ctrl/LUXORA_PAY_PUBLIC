package com.luxorapay.admin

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
        val store = SecurePrefsStore(this, "luxora_admin_prefs")
        val api = LuxoraApiClient(store)
        setContent {
            LuxoraAdminApp(store, api)
        }
    }
}

private enum class AdminTab(val icon: ImageVector) {
    DASHBOARD(Icons.Rounded.Dashboard),
    USERS(Icons.Rounded.People),
    APPROVALS(Icons.Rounded.FactCheck),
    PAYMENTS(Icons.Rounded.AccountBalance),
    CONTROLS(Icons.Rounded.AdminPanelSettings),
}

@Composable
private fun LuxoraAdminApp(store: SecurePrefsStore, api: LuxoraApiClient) {
    var darkTheme by remember { mutableStateOf(store.darkTheme) }
    var lang by remember { mutableStateOf(store.language) }
    var showSplash by remember { mutableStateOf(true) }
    var isLoggedIn by remember { mutableStateOf(!store.token.isNullOrBlank()) }
    var mustChangePassword by remember { mutableStateOf(false) }

    CompositionLocalProvider(LocalLuxoraStrings provides stringsFor(lang)) {
        LuxoraPayTheme(
            darkTheme = darkTheme,
            accentPrimary = LuxoraGold,
            accentSecondary = LuxoraElectricBlue,
            accentTertiary = LuxoraPurple,
        ) {
            when {
                showSplash -> LuxoraSplashScreen(
                    appTitle = "LUXORA ADMIN",
                    subtitle = "Master Governance & Financial Control",
                    onFinished = { showSplash = false },
                )
                !isLoggedIn -> AdminLoginScreen(
                    store = store,
                    api = api,
                    onLoginSuccess = { forcePw ->
                        mustChangePassword = forcePw
                        isLoggedIn = true
                    },
                )
                mustChangePassword -> AdminForcePasswordScreen(
                    api = api,
                    store = store,
                    onChanged = { mustChangePassword = false },
                    onLogout = { store.clearSession(); isLoggedIn = false; mustChangePassword = false },
                )
                else -> AdminMainShell(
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
 * STRICT ADMIN LOGIN: Administrator Username + Password + Show/Hide Eye toggle ONLY.
 * NO public registration, NO Google, NO email, NO mobile, NO OTP.
 */
@Composable
private fun AdminLoginScreen(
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
            LuxoraBrandMark(size = 80.dp, primary = LuxoraGold, secondary = LuxoraCyan)
            Spacer(Modifier.height(14.dp))
            Text("LUXORA PAY ADMIN", style = MaterialTheme.typography.headlineMedium, color = glass.textPrimary)
            Text("Restricted Administrator Console", style = MaterialTheme.typography.labelMedium, color = LuxoraGold)
            Spacer(Modifier.height(20.dp))

            GlassCard(rgbBorder = true, modifier = Modifier.fillMaxWidth()) {
                GlassTextField(username, { username = it }, "Administrator Username", leadingIcon = Icons.Rounded.AdminPanelSettings)
                Spacer(Modifier.height(12.dp))
                GlassPasswordField(password, { password = it }, "Administrator Password", leadingIcon = Icons.Rounded.Lock)
                Spacer(Modifier.height(16.dp))
                ShinyGlassButton(
                    text = s.login,
                    loading = loading,
                    icon = Icons.Rounded.Shield,
                    colors = listOf(LuxoraGold, LuxoraElectricBlue),
                    modifier = Modifier.fillMaxWidth(),
                    onClick = {
                        loading = true; errorMsg = null
                        scope.launch {
                            val r = api.post(
                                "/api/v1/admin/auth/login",
                                JSONObject().put("username", username.trim()).put("password", password),
                                includeAuth = false,
                            )
                            loading = false
                            if (r.ok) {
                                store.token = r.json.getString("token")
                                val forcePw = r.json.optJSONObject("admin")?.optBoolean("mustChangePassword") ?: false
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
                "Separate credentials from Wallet Operator App. Rate-limited with mandatory audit logging. Zero OTP.",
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
private fun AdminForcePasswordScreen(
    api: LuxoraApiClient,
    store: SecurePrefsStore,
    onChanged: () -> Unit,
    onLogout: () -> Unit,
) {
    val s = LocalLuxoraStrings.current
    val glass = LocalLuxoraGlass.current
    val scope = rememberCoroutineScope()
    var curPw by remember { mutableStateOf("") }
    var newPw by remember { mutableStateOf("") }
    var msg by remember { mutableStateOf<String?>(null) }
    var loading by remember { mutableStateOf(false) }

    WaterGlassBackground {
        Column(modifier = Modifier.fillMaxSize().padding(20.dp), verticalArrangement = Arrangement.Center) {
            GlassCard(rgbBorder = true) {
                Text("Rotate Temporary Super Admin Password", style = MaterialTheme.typography.headlineMedium, color = LuxoraGold)
                Spacer(Modifier.height(6.dp))
                Text("Use 10+ characters with uppercase, lowercase, number, and symbol.", style = MaterialTheme.typography.bodyMedium, color = glass.textSecondary)
                Spacer(Modifier.height(14.dp))
                GlassPasswordField(curPw, { curPw = it }, s.currentPassword, leadingIcon = Icons.Rounded.Lock)
                Spacer(Modifier.height(10.dp))
                GlassPasswordField(newPw, { newPw = it }, s.newPassword, leadingIcon = Icons.Rounded.LockReset)
                Spacer(Modifier.height(14.dp))
                ShinyGlassButton(s.changePassword, loading = loading, modifier = Modifier.fillMaxWidth(), onClick = {
                    loading = true; msg = null
                    scope.launch {
                        val r = api.post("/api/v1/admin/auth/change-password", JSONObject().put("currentPassword", curPw).put("newPassword", newPw))
                        loading = false
                        if (r.ok) {
                            r.json.optString("token").takeIf { it.isNotBlank() }?.let { store.token = it }
                            onChanged()
                        } else msg = r.errorMessage
                    }
                })
                TextButton(onClick = onLogout, modifier = Modifier.align(Alignment.CenterHorizontally)) { Text(s.logout) }
                if (!msg.isNullOrBlank()) Text(msg!!, color = LuxoraRose, style = MaterialTheme.typography.bodyMedium)
            }
        }
    }
}

@Composable
private fun AdminMainShell(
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

    var tab by remember { mutableStateOf(AdminTab.DASHBOARD) }
    var dash by remember { mutableStateOf<JSONObject?>(null) }
    var users by remember { mutableStateOf(JSONArray()) }
    var deposits by remember { mutableStateOf(JSONArray()) }
    var withdrawals by remember { mutableStateOf(JSONArray()) }
    var payAccounts by remember { mutableStateOf(JSONArray()) }
    var settingsMap by remember { mutableStateOf(JSONObject()) }
    var auditLogs by remember { mutableStateOf(JSONArray()) }
    var refreshing by remember { mutableStateOf(false) }

    var pendingConfirm by remember { mutableStateOf<Triple<String, String, () -> Unit>?>(null) }

    fun refreshAll() {
        refreshing = true
        scope.launch {
            val d = api.get("/api/v1/admin/dashboard")
            if (d.statusCode == 401 || d.statusCode == 403) {
                onLoggedOut()
                return@launch
            }
            if (d.ok) {
                dash = d.json
                settingsMap = d.json.optJSONObject("settings") ?: JSONObject()
            }
            api.get("/api/v1/admin/users").takeIf { it.ok }?.let { users = it.json.optJSONArray("items") ?: JSONArray() }
            api.get("/api/v1/admin/deposits").takeIf { it.ok }?.let { deposits = it.json.optJSONArray("items") ?: JSONArray() }
            api.get("/api/v1/admin/withdrawals").takeIf { it.ok }?.let { withdrawals = it.json.optJSONArray("items") ?: JSONArray() }
            api.get("/api/v1/admin/payment-accounts").takeIf { it.ok }?.let { payAccounts = it.json.optJSONArray("items") ?: JSONArray() }
            api.get("/api/v1/admin/audit-logs").takeIf { it.ok }?.let { auditLogs = it.json.optJSONArray("items") ?: JSONArray() }
            refreshing = false
        }
    }

    LaunchedEffect(Unit) { refreshAll() }

    pendingConfirm?.let { (title, msg, action) ->
        ConfirmActionDialog(
            title = title,
            message = msg,
            confirmText = s.confirm,
            cancelText = s.cancel,
            onConfirm = { pendingConfirm = null; action() },
            onDismiss = { pendingConfirm = null },
        )
    }

    Scaffold(
        containerColor = Color.Transparent,
        bottomBar = {
            NavigationBar(containerColor = if (glass.isDark) Color(0xE60B0E1A) else Color(0xF0FFFFFF)) {
                val labels = mapOf(
                    AdminTab.DASHBOARD to s.home,
                    AdminTab.USERS to s.users,
                    AdminTab.APPROVALS to "Queue",
                    AdminTab.PAYMENTS to s.paymentSettings,
                    AdminTab.CONTROLS to s.controls,
                )
                AdminTab.entries.forEach { item ->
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
                    LuxoraBrandMark(size = 38.dp, primary = LuxoraGold, secondary = LuxoraCyan)
                    Spacer(Modifier.width(10.dp))
                    Column(modifier = Modifier.weight(1f)) {
                        Text("LUXORA ADMIN", style = MaterialTheme.typography.titleLarge, color = glass.textPrimary)
                        Text("SUPER_ADMIN • Master Governance", style = MaterialTheme.typography.labelSmall, color = LuxoraGold)
                    }
                    IconButton(onClick = { refreshAll() }) {
                        if (refreshing) CircularProgressIndicator(modifier = Modifier.size(18.dp), strokeWidth = 2.dp, color = LuxoraGold)
                        else Icon(Icons.Rounded.Refresh, contentDescription = s.refresh, tint = LuxoraGold)
                    }
                }

                Crossfade(targetState = tab, modifier = Modifier.weight(1f), label = "adminTab") { active ->
                    when (active) {
                        AdminTab.DASHBOARD -> {
                            val uObj = dash?.optJSONObject("users")
                            val dObj = dash?.optJSONObject("deposits")
                            val wObj = dash?.optJSONObject("withdrawals")
                            val rObj = dash?.optJSONObject("referrals")
                            LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                                item {
                                    GlassCard(rgbBorder = true) {
                                        Text("Outstanding Payable Balances", style = MaterialTheme.typography.labelMedium, color = glass.textSecondary)
                                        AnimatedInrBalance(dash?.optLong("outstandingPayablePaise") ?: 0L, fontSizeSp = 32, color = LuxoraGold)
                                        Spacer(Modifier.height(6.dp))
                                        val bal = dash?.optJSONObject("ledgerIntegrity")?.optBoolean("balanced") ?: true
                                        StatusBadge(if (bal) "LEDGER INTEGRITY OK" else "IMBALANCE ALERT")
                                    }
                                }
                                item {
                                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                        MetricTile("Total / Active Users", "${uObj?.optInt("total") ?: 0} / ${uObj?.optInt("active") ?: 0}", Modifier.weight(1f))
                                        MetricTile("Blocked Users", "${uObj?.optInt("blocked") ?: 0}", Modifier.weight(1f), LuxoraRose)
                                    }
                                }
                                item {
                                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                        MetricTile("Approved Deposits", formatInrFromPaise(dObj?.optLong("approvedPaise") ?: 0L), Modifier.weight(1f), LuxoraEmerald)
                                        MetricTile("Pending Deposits", formatInrFromPaise(dObj?.optLong("pendingPaise") ?: 0L), Modifier.weight(1f), LuxoraAmber)
                                    }
                                }
                                item {
                                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                        MetricTile("Completed Payouts", formatInrFromPaise(wObj?.optLong("completedPaise") ?: 0L), Modifier.weight(1f), LuxoraCyan)
                                        MetricTile("Pending Payouts", formatInrFromPaise(wObj?.optLong("pendingPaise") ?: 0L), Modifier.weight(1f), LuxoraSoftViolet)
                                    }
                                }
                                item {
                                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                        MetricTile("Rejected Deposits", formatInrFromPaise(dObj?.optLong("rejectedPaise") ?: 0L), Modifier.weight(1f), LuxoraRose)
                                        MetricTile("Referrals / Rewards", "${rObj?.optInt("totalCount") ?: 0} • ${formatInrFromPaise(rObj?.optLong("totalRewardPaise") ?: 0L)}", Modifier.weight(1f), LuxoraGold)
                                    }
                                }
                                item {
                                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                        MetricTile("Daily Approved", formatInrFromPaise(dObj?.optLong("dailyApprovedPaise") ?: 0L), Modifier.weight(1f))
                                        MetricTile("Monthly Approved", formatInrFromPaise(dObj?.optLong("monthlyApprovedPaise") ?: 0L), Modifier.weight(1f))
                                    }
                                }
                            }
                        }
                        AdminTab.USERS -> {
                            var query by remember { mutableStateOf("") }
                            val filtered = (0 until users.length()).map { users.getJSONObject(it) }.filter {
                                query.isBlank() ||
                                    it.optString("uid10").contains(query, true) ||
                                    it.optString("email").contains(query, true) ||
                                    it.optString("fullName").contains(query, true)
                            }
                            Column(modifier = Modifier.fillMaxSize()) {
                                GlassTextField(
                                    query, { query = it }, "Search UID, email, or name",
                                    leadingIcon = Icons.Rounded.Search,
                                    modifier = Modifier.padding(horizontal = 16.dp),
                                )
                                LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                                    items(filtered) { u ->
                                        val id = u.optString("id")
                                        val status = u.optString("status")
                                        val bal = u.optJSONObject("wallet")?.optLong("availablePaise") ?: 0L
                                        GlassCard(padding = PaddingValues(14.dp)) {
                                            Row(verticalAlignment = Alignment.CenterVertically) {
                                                Column(modifier = Modifier.weight(1f)) {
                                                    Text(u.optString("fullName"), style = MaterialTheme.typography.titleMedium, color = glass.textPrimary)
                                                    Text("UID: ${u.optString("uid10")} • ${u.optString("email")}", style = MaterialTheme.typography.labelSmall, color = glass.textSecondary)
                                                    Text("Balance: ${formatInrFromPaise(bal)} • Refs: ${u.optInt("referralCount")}", style = MaterialTheme.typography.labelSmall, color = LuxoraCyan)
                                                }
                                                StatusBadge(status)
                                            }
                                            Spacer(Modifier.height(8.dp))
                                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                                if (status == "ACTIVE") {
                                                    GlassOutlinedButton("Block", onClick = {
                                                        pendingConfirm = Triple(
                                                            "Block User ${u.optString("uid10")}?",
                                                            "This revokes active sessions and blocks login immediately.",
                                                        ) {
                                                            scope.launch {
                                                                val r = api.post(
                                                                    "/api/v1/admin/users/$id/status",
                                                                    JSONObject().put("status", "BLOCKED").put("reason", "Admin action").put("confirmed", true),
                                                                )
                                                                Toast.makeText(ctx, if (r.ok) "User blocked" else r.errorMessage, Toast.LENGTH_SHORT).show()
                                                                refreshAll()
                                                            }
                                                        }
                                                    })
                                                } else {
                                                    GlassOutlinedButton("Unblock", onClick = {
                                                        pendingConfirm = Triple(
                                                            "Restore User ${u.optString("uid10")}?",
                                                            "Reactivate access for this account?",
                                                        ) {
                                                            scope.launch {
                                                                val r = api.post(
                                                                    "/api/v1/admin/users/$id/status",
                                                                    JSONObject().put("status", "ACTIVE").put("reason", "Admin restored").put("confirmed", true),
                                                                )
                                                                Toast.makeText(ctx, if (r.ok) "User restored" else r.errorMessage, Toast.LENGTH_SHORT).show()
                                                                refreshAll()
                                                            }
                                                        }
                                                    })
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                        AdminTab.APPROVALS -> {
                            var showDeps by remember { mutableStateOf(true) }
                            var payoutRefInput by remember { mutableStateOf("") }
                            var completingWdId by remember { mutableStateOf<String?>(null) }

                            Column(modifier = Modifier.fillMaxSize()) {
                                Row(modifier = Modifier.padding(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                    FilterChip(selected = showDeps, onClick = { showDeps = true }, label = { Text("Deposits (${deposits.length()})") })
                                    FilterChip(selected = !showDeps, onClick = { showDeps = false }, label = { Text("Withdrawals (${withdrawals.length()})") })
                                }
                                if (completingWdId != null) {
                                    GlassCard(rgbBorder = true, modifier = Modifier.padding(16.dp)) {
                                        Text("Record Verified Bank/UPI Payout Reference", style = MaterialTheme.typography.titleMedium, color = LuxoraGold)
                                        Spacer(Modifier.height(8.dp))
                                        GlassTextField(payoutRefInput, { payoutRefInput = it }, "UTR / IMPS / UPI Reference")
                                        Spacer(Modifier.height(8.dp))
                                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                            ShinyGlassButton(s.completePayout, modifier = Modifier.weight(1f), onClick = {
                                                val targetId = completingWdId!!
                                                val refVal = payoutRefInput.trim()
                                                pendingConfirm = Triple("Confirm Paid Withdrawal", "Mark completed ONLY after funds are sent. Ref: $refVal") {
                                                    scope.launch {
                                                        val r = api.post(
                                                            "/api/v1/admin/withdrawals/$targetId/complete",
                                                            JSONObject().put("payoutReference", refVal).put("confirmed", true),
                                                        )
                                                        Toast.makeText(ctx, if (r.ok) "Withdrawal marked completed!" else r.errorMessage, Toast.LENGTH_LONG).show()
                                                        if (r.ok) { completingWdId = null; payoutRefInput = ""; refreshAll() }
                                                    }
                                                }
                                            })
                                            GlassOutlinedButton(s.cancel, onClick = { completingWdId = null })
                                        }
                                    }
                                }
                                LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                                    if (showDeps) {
                                        items((0 until deposits.length()).map { deposits.getJSONObject(it) }) { d ->
                                            val st = d.optString("status")
                                            val id = d.optString("id")
                                            GlassCard(padding = PaddingValues(14.dp)) {
                                                Row(verticalAlignment = Alignment.CenterVertically) {
                                                    Column(modifier = Modifier.weight(1f)) {
                                                        Text("${d.optString("requestCode")} • ${formatInrFromPaise(d.optLong("amountPaise"))}", style = MaterialTheme.typography.titleMedium, color = glass.textPrimary)
                                                        Text("UID: ${d.optString("uid10")} • UTR: ${d.optString("utrReference").ifBlank { "-" }}", style = MaterialTheme.typography.labelSmall, color = glass.textSecondary)
                                                    }
                                                    StatusBadge(st)
                                                }
                                                if (st == "PENDING" || st == "AWAITING_REVIEW") {
                                                    Spacer(Modifier.height(8.dp))
                                                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                                        ShinyGlassButton(s.approve, colors = listOf(LuxoraEmerald, LuxoraCyan), modifier = Modifier.weight(1f), onClick = {
                                                            pendingConfirm = Triple("Approve Deposit ${d.optString("requestCode")}?", "Credit ${formatInrFromPaise(d.optLong("amountPaise"))} to ledger?") {
                                                                scope.launch {
                                                                    val r = api.post("/api/v1/admin/deposits/$id/approve", JSONObject().put("confirmed", true))
                                                                    Toast.makeText(ctx, if (r.ok) "Deposit approved & credited" else r.errorMessage, Toast.LENGTH_LONG).show()
                                                                    refreshAll()
                                                                }
                                                            }
                                                        })
                                                        GlassOutlinedButton(s.reject, onClick = {
                                                            pendingConfirm = Triple("Reject Deposit?", "Reject ${d.optString("requestCode")} without crediting?") {
                                                                scope.launch {
                                                                    val r = api.post("/api/v1/admin/deposits/$id/reject", JSONObject().put("reason", "Payment verification failed").put("confirmed", true))
                                                                    Toast.makeText(ctx, if (r.ok) "Deposit rejected" else r.errorMessage, Toast.LENGTH_SHORT).show()
                                                                    refreshAll()
                                                                }
                                                            }
                                                        })
                                                    }
                                                }
                                            }
                                        }
                                    } else {
                                        items((0 until withdrawals.length()).map { withdrawals.getJSONObject(it) }) { w ->
                                            val st = w.optString("status")
                                            val id = w.optString("id")
                                            val dest = w.optJSONObject("destination")
                                            GlassCard(padding = PaddingValues(14.dp)) {
                                                Row(verticalAlignment = Alignment.CenterVertically) {
                                                    Column(modifier = Modifier.weight(1f)) {
                                                        Text("${w.optString("requestCode")} • Net ${formatInrFromPaise(w.optLong("netAmountPaise"))}", style = MaterialTheme.typography.titleMedium, color = glass.textPrimary)
                                                        Text("UID: ${w.optString("uid10")} • ${dest?.optString("accountHolderName").orEmpty()}", style = MaterialTheme.typography.labelSmall, color = glass.textSecondary)
                                                        val destTxt = if (dest?.optString("type") == "UPI") dest.optString("upiIdFull") else "${dest?.optString("bankName")} • ${dest?.optString("accountNumberMasked")} • ${dest?.optString("ifscCode")}"
                                                        Text(destTxt, style = MaterialTheme.typography.labelSmall, color = LuxoraCyan)
                                                    }
                                                    StatusBadge(st)
                                                }
                                                if (st == "PENDING" || st == "PROCESSING") {
                                                    Spacer(Modifier.height(8.dp))
                                                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                                        ShinyGlassButton(s.completePayout, modifier = Modifier.weight(1f), onClick = {
                                                            completingWdId = id; payoutRefInput = ""
                                                        })
                                                        GlassOutlinedButton(s.reject, onClick = {
                                                            pendingConfirm = Triple("Reject & Refund?", "Return hold to user available balance?") {
                                                                scope.launch {
                                                                    val r = api.post("/api/v1/admin/withdrawals/$id/reject", JSONObject().put("reason", "Destination or compliance check failed").put("confirmed", true))
                                                                    Toast.makeText(ctx, if (r.ok) "Withdrawal rejected & refunded" else r.errorMessage, Toast.LENGTH_SHORT).show()
                                                                    refreshAll()
                                                                }
                                                            }
                                                        })
                                                    }
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                        AdminTab.PAYMENTS -> {
                            var label by remember { mutableStateOf("") }
                            var holder by remember { mutableStateOf("") }
                            var upi by remember { mutableStateOf("") }
                            var bank by remember { mutableStateOf("") }
                            var ifsc by remember { mutableStateOf("") }
                            var showAdd by remember { mutableStateOf(false) }

                            LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                                item {
                                    ShinyGlassButton(if (showAdd) "Close Form" else "+ Add Deposit Payment Account", modifier = Modifier.fillMaxWidth(), onClick = { showAdd = !showAdd })
                                }
                                if (showAdd) {
                                    item {
                                        GlassCard(rgbBorder = true) {
                                            GlassTextField(label, { label = it }, "Account Label")
                                            Spacer(Modifier.height(8.dp))
                                            GlassTextField(holder, { holder = it }, "Business Account Holder Name")
                                            Spacer(Modifier.height(8.dp))
                                            GlassTextField(upi, { upi = it }, "Business UPI ID")
                                            Spacer(Modifier.height(8.dp))
                                            GlassTextField(bank, { bank = it }, "Bank Name")
                                            Spacer(Modifier.height(8.dp))
                                            GlassTextField(ifsc, { ifsc = it.uppercase() }, "IFSC Code")
                                            Spacer(Modifier.height(10.dp))
                                            ShinyGlassButton("Save & Set Default", modifier = Modifier.fillMaxWidth(), onClick = {
                                                scope.launch {
                                                    val r = api.post(
                                                        "/api/v1/admin/payment-accounts",
                                                        JSONObject()
                                                            .put("purpose", "DEPOSIT")
                                                            .put("accountLabel", label.trim())
                                                            .put("accountHolderName", holder.trim())
                                                            .put("businessUpiId", upi.trim())
                                                            .put("bankName", bank.trim())
                                                            .put("ifscCode", ifsc.trim().uppercase())
                                                            .put("isDefault", true),
                                                    )
                                                    Toast.makeText(ctx, if (r.ok) "Payment account added" else r.errorMessage, Toast.LENGTH_SHORT).show()
                                                    if (r.ok) { showAdd = false; label = ""; holder = ""; upi = ""; bank = ""; ifsc = ""; refreshAll() }
                                                }
                                            })
                                        }
                                    }
                                }
                                items((0 until payAccounts.length()).map { payAccounts.getJSONObject(it) }) { a ->
                                    val id = a.optString("id")
                                    val active = a.optBoolean("isActive")
                                    val isDef = a.optBoolean("isDefault")
                                    GlassCard {
                                        Row(verticalAlignment = Alignment.CenterVertically) {
                                            Column(modifier = Modifier.weight(1f)) {
                                                Text(a.optString("accountLabel") + if (isDef) " ★ DEFAULT" else "", style = MaterialTheme.typography.titleMedium, color = glass.textPrimary)
                                                Text("${a.optString("purpose")} • ${a.optString("businessUpiId")}", style = MaterialTheme.typography.labelSmall, color = LuxoraCyan)
                                                Text("${a.optString("bankName")} • ${a.optString("ifscCode")}", style = MaterialTheme.typography.labelSmall, color = glass.textSecondary)
                                            }
                                            StatusBadge(if (active) "ACTIVE" else "INACTIVE")
                                        }
                                        Spacer(Modifier.height(8.dp))
                                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                            GlassOutlinedButton(if (active) "Deactivate" else "Activate", onClick = {
                                                scope.launch {
                                                    api.patch("/api/v1/admin/payment-accounts/$id", JSONObject().put("isActive", !active))
                                                    refreshAll()
                                                }
                                            })
                                            if (!isDef && active) {
                                                GlassOutlinedButton("Set Default", onClick = {
                                                    scope.launch {
                                                        api.patch("/api/v1/admin/payment-accounts/$id", JSONObject().put("isDefault", true))
                                                        refreshAll()
                                                    }
                                                })
                                            }
                                        }
                                    }
                                }
                            }
                        }
                        AdminTab.CONTROLS -> {
                            var srvUrl by remember { mutableStateOf(store.baseUrl) }
                            LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                                item {
                                    GlassCard(rgbBorder = true) {
                                        Text("Master System Controls", style = MaterialTheme.typography.titleLarge, color = LuxoraGold)
                                        Spacer(Modifier.height(8.dp))
                                        val toggles = listOf(
                                            "registration_enabled" to "Public Registration",
                                            "deposits_enabled" to "Deposit Requests",
                                            "withdrawals_enabled" to "Withdrawal Requests",
                                            "referrals_enabled" to "Referral Campaign",
                                            "maintenance_mode" to "Maintenance Mode",
                                        )
                                        toggles.forEach { (key, title) ->
                                            val cur = settingsMap.optString(key, "true") == "true"
                                            Row(modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                                                Text(title, style = MaterialTheme.typography.bodyLarge, color = glass.textPrimary, modifier = Modifier.weight(1f))
                                                Switch(checked = cur, onCheckedChange = { next ->
                                                    scope.launch {
                                                        api.patch("/api/v1/admin/settings", JSONObject().put(key, next.toString()))
                                                        refreshAll()
                                                    }
                                                })
                                            }
                                        }
                                    }
                                }
                                item {
                                    GlassCard {
                                        Text(s.language, style = MaterialTheme.typography.titleMedium, color = glass.textPrimary)
                                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                            FilterChip(selected = lang == "en", onClick = { onChangeLang("en") }, label = { Text("English") })
                                            FilterChip(selected = lang == "hi", onClick = { onChangeLang("hi") }, label = { Text("हिंदी") })
                                            FilterChip(selected = lang == "bn", onClick = { onChangeLang("bn") }, label = { Text("বাংলা") })
                                        }
                                        Spacer(Modifier.height(8.dp))
                                        Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                                            Text(if (darkTheme) s.darkMode else s.lightMode, style = MaterialTheme.typography.bodyLarge, color = glass.textPrimary, modifier = Modifier.weight(1f))
                                            Switch(checked = darkTheme, onCheckedChange = { onToggleTheme() })
                                        }
                                    }
                                }
                                item {
                                    GlassCard {
                                        GlassTextField(srvUrl, { srvUrl = it }, s.serverUrl)
                                        Spacer(Modifier.height(8.dp))
                                        ShinyGlassButton(s.save, modifier = Modifier.fillMaxWidth(), onClick = {
                                            store.baseUrl = srvUrl.trim(); Toast.makeText(ctx, "Saved backend URL", Toast.LENGTH_SHORT).show()
                                        })
                                    }
                                }
                                item {
                                    Text("${s.auditLogs} (${auditLogs.length()})", style = MaterialTheme.typography.titleMedium, color = glass.textPrimary)
                                }
                                items((0 until minOf(auditLogs.length(), 15)).map { auditLogs.getJSONObject(it) }) { a ->
                                    GlassCard(padding = PaddingValues(12.dp)) {
                                        Text(a.optString("action"), style = MaterialTheme.typography.labelLarge, color = LuxoraCyan)
                                        Text("${a.optString("actorRole")} • ${a.optString("appAudience")} • ${shortDate(a.optString("createdAt"))}", style = MaterialTheme.typography.labelSmall, color = glass.textSecondary)
                                    }
                                }
                                item {
                                    ShinyGlassButton(s.logout, colors = listOf(LuxoraRose, Color(0xFF9F1239)), icon = Icons.Rounded.Logout, modifier = Modifier.fillMaxWidth(), onClick = {
                                        scope.launch { api.post("/api/v1/admin/auth/logout"); onLoggedOut() }
                                    })
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}
