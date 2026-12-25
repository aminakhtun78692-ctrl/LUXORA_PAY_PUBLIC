package com.luxorapay.publicapp

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.os.Bundle
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.animation.Crossfade
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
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
        val store = SecurePrefsStore(this, "luxora_public_prefs")
        val api = LuxoraApiClient(store)
        setContent {
            LuxoraPublicApp(store = store, api = api)
        }
    }
}

private enum class AuthMode { LOGIN, REGISTER, FORGOT, RESET }
private enum class PublicTab(val icon: ImageVector) {
    HOME(Icons.Rounded.Home),
    WALLET(Icons.Rounded.AccountBalanceWallet),
    DEPOSIT(Icons.Rounded.ArrowDownward),
    WITHDRAW(Icons.Rounded.ArrowUpward),
    MORE(Icons.Rounded.GridView),
}
private enum class MoreSubPage { MENU, REFERRALS, NOTIFICATIONS, SUPPORT, SETTINGS }

@Composable
private fun LuxoraPublicApp(store: SecurePrefsStore, api: LuxoraApiClient) {
    var darkTheme by remember { mutableStateOf(store.darkTheme) }
    var lang by remember { mutableStateOf(store.language) }
    var showSplash by remember { mutableStateOf(true) }
    var isLoggedIn by remember { mutableStateOf(!store.token.isNullOrBlank()) }
    var devVerifyToken by remember { mutableStateOf<String?>(null) }

    CompositionLocalProvider(LocalLuxoraStrings provides stringsFor(lang)) {
        LuxoraPayTheme(
            darkTheme = darkTheme,
            accentPrimary = LuxoraCyan,
            accentSecondary = LuxoraElectricBlue,
            accentTertiary = LuxoraPurple,
        ) {
            when {
                showSplash -> LuxoraSplashScreen(
                    appTitle = "LUXORA PAY",
                    subtitle = LocalLuxoraStrings.current.appTagline,
                    onFinished = { showSplash = false },
                )
                !isLoggedIn -> PublicAuthScreen(
                    store = store,
                    api = api,
                    onAuthenticated = { verifyTok ->
                        devVerifyToken = verifyTok
                        isLoggedIn = true
                    },
                )
                else -> PublicMainShell(
                    store = store,
                    api = api,
                    lang = lang,
                    darkTheme = darkTheme,
                    initialVerifyToken = devVerifyToken,
                    onChangeLang = {
                        lang = it
                        store.language = it
                    },
                    onToggleTheme = {
                        darkTheme = !darkTheme
                        store.darkTheme = darkTheme
                    },
                    onLoggedOut = {
                        store.clearSession()
                        devVerifyToken = null
                        isLoggedIn = false
                    },
                )
            }
        }
    }
}

@Composable
private fun PublicAuthScreen(
    store: SecurePrefsStore,
    api: LuxoraApiClient,
    onAuthenticated: (String?) -> Unit,
) {
    val s = LocalLuxoraStrings.current
    val glass = LocalLuxoraGlass.current
    val scope = rememberCoroutineScope()
    val ctx = LocalContext.current

    var mode by remember { mutableStateOf(AuthMode.LOGIN) }
    var fullName by remember { mutableStateOf("") }
    var email by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var referralCode by remember { mutableStateOf("") }
    var resetToken by remember { mutableStateOf("") }
    var newPassword by remember { mutableStateOf("") }
    var serverUrl by remember { mutableStateOf(store.baseUrl) }
    var showServerCfg by remember { mutableStateOf(false) }
    var loading by remember { mutableStateOf(false) }
    var message by remember { mutableStateOf<String?>(null) }
    var isError by remember { mutableStateOf(false) }

    WaterGlassBackground {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .statusBarsPadding()
                .navigationBarsPadding()
                .verticalScroll(rememberScrollState())
                .padding(20.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Spacer(Modifier.height(14.dp))
            LuxoraBrandMark(size = 74.dp, primary = LuxoraCyan, secondary = LuxoraPurple)
            Spacer(Modifier.height(12.dp))
            Text("LUXORA PAY", style = MaterialTheme.typography.headlineLarge, color = glass.textPrimary)
            Text(s.noOtpNote, style = MaterialTheme.typography.labelMedium, color = glass.accentPrimary)
            Spacer(Modifier.height(14.dp))
            SandboxBanner(s.sandboxNotice)
            Spacer(Modifier.height(16.dp))

            GlassCard(rgbBorder = true, modifier = Modifier.fillMaxWidth()) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    FilterChip(
                        selected = mode == AuthMode.LOGIN,
                        onClick = { mode = AuthMode.LOGIN; message = null },
                        label = { Text(s.login) },
                        modifier = Modifier.weight(1f),
                    )
                    FilterChip(
                        selected = mode == AuthMode.REGISTER,
                        onClick = { mode = AuthMode.REGISTER; message = null },
                        label = { Text(s.register) },
                        modifier = Modifier.weight(1f),
                    )
                }
                Spacer(Modifier.height(12.dp))

                Crossfade(targetState = mode, label = "authMode") { current ->
                    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        when (current) {
                            AuthMode.LOGIN -> {
                                GlassTextField(email, { email = it }, s.email, leadingIcon = Icons.Rounded.Email, keyboardType = KeyboardType.Email)
                                GlassPasswordField(password, { password = it }, s.password, leadingIcon = Icons.Rounded.Lock)
                                TextButton(onClick = { mode = AuthMode.FORGOT; message = null }, modifier = Modifier.align(Alignment.End)) {
                                    Text(s.forgotPassword, color = glass.accentPrimary)
                                }
                                ShinyGlassButton(
                                    text = s.login,
                                    loading = loading,
                                    icon = Icons.Rounded.Login,
                                    modifier = Modifier.fillMaxWidth(),
                                    onClick = {
                                        loading = true; message = null
                                        scope.launch {
                                            val resp = api.post(
                                                "/api/v1/public/auth/login",
                                                JSONObject().put("email", email.trim()).put("password", password),
                                                includeAuth = false,
                                            )
                                            loading = false
                                            if (resp.ok) {
                                                store.token = resp.json.getString("token")
                                                onAuthenticated(null)
                                            } else {
                                                isError = true; message = resp.errorMessage
                                            }
                                        }
                                    },
                                )
                                GlassOutlinedButton(
                                    text = s.googleSignIn,
                                    icon = Icons.Rounded.AccountCircle,
                                    modifier = Modifier.fillMaxWidth(),
                                    onClick = {
                                        Toast.makeText(
                                            ctx,
                                            "Configure GOOGLE_OAUTH_CLIENT_ID in backend .env to enable live Google Sign-In.",
                                            Toast.LENGTH_LONG,
                                        ).show()
                                    },
                                )
                            }
                            AuthMode.REGISTER -> {
                                GlassTextField(fullName, { fullName = it }, s.fullName, leadingIcon = Icons.Rounded.Person)
                                GlassTextField(email, { email = it }, s.email, leadingIcon = Icons.Rounded.Email, keyboardType = KeyboardType.Email)
                                GlassPasswordField(password, { password = it }, s.password, leadingIcon = Icons.Rounded.Lock)
                                GlassTextField(referralCode, { referralCode = it.uppercase() }, "Referral Code (Optional)", leadingIcon = Icons.Rounded.CardGiftcard)
                                Text(
                                    "No mobile number required. Email verification uses a secure link (no OTP).",
                                    style = MaterialTheme.typography.labelSmall,
                                    color = glass.textSecondary,
                                )
                                ShinyGlassButton(
                                    text = s.register,
                                    loading = loading,
                                    icon = Icons.Rounded.PersonAdd,
                                    modifier = Modifier.fillMaxWidth(),
                                    onClick = {
                                        loading = true; message = null
                                        scope.launch {
                                            val payload = JSONObject()
                                                .put("fullName", fullName.trim())
                                                .put("email", email.trim())
                                                .put("password", password)
                                                .put("preferredLanguage", store.language)
                                            if (referralCode.isNotBlank()) payload.put("referralCode", referralCode.trim())
                                            val resp = api.post("/api/v1/public/auth/register", payload, includeAuth = false)
                                            loading = false
                                            if (resp.ok) {
                                                store.token = resp.json.getString("token")
                                                val devTok = resp.json.optJSONObject("verification")?.optString("devToken")?.ifBlank { null }
                                                onAuthenticated(devTok)
                                            } else {
                                                isError = true; message = resp.errorMessage
                                            }
                                        }
                                    },
                                )
                            }
                            AuthMode.FORGOT -> {
                                Text(
                                    "Enter your email to receive a secure password reset link. We never send OTPs.",
                                    style = MaterialTheme.typography.bodyMedium,
                                    color = glass.textSecondary,
                                )
                                GlassTextField(email, { email = it }, s.email, leadingIcon = Icons.Rounded.Email, keyboardType = KeyboardType.Email)
                                ShinyGlassButton(
                                    text = "Send Reset Link",
                                    loading = loading,
                                    modifier = Modifier.fillMaxWidth(),
                                    onClick = {
                                        loading = true; message = null
                                        scope.launch {
                                            val resp = api.post(
                                                "/api/v1/public/auth/forgot-password",
                                                JSONObject().put("email", email.trim()),
                                                includeAuth = false,
                                            )
                                            loading = false
                                            if (resp.ok) {
                                                isError = false
                                                val devTok = resp.json.optString("devToken").ifBlank { null }
                                                if (devTok != null) {
                                                    resetToken = devTok
                                                    message = "Sandbox preview token loaded. Set your new password below."
                                                    mode = AuthMode.RESET
                                                } else {
                                                    message = resp.json.optString("message")
                                                }
                                            } else {
                                                isError = true; message = resp.errorMessage
                                            }
                                        }
                                    },
                                )
                                TextButton(onClick = { mode = AuthMode.RESET }) { Text("Have a reset link token?", color = glass.accentPrimary) }
                            }
                            AuthMode.RESET -> {
                                GlassTextField(resetToken, { resetToken = it }, "Reset Link Token", leadingIcon = Icons.Rounded.Key)
                                GlassPasswordField(newPassword, { newPassword = it }, s.newPassword, leadingIcon = Icons.Rounded.LockReset)
                                ShinyGlassButton(
                                    text = s.resetPassword,
                                    loading = loading,
                                    modifier = Modifier.fillMaxWidth(),
                                    onClick = {
                                        loading = true; message = null
                                        scope.launch {
                                            val resp = api.post(
                                                "/api/v1/public/auth/reset-password",
                                                JSONObject().put("token", resetToken.trim()).put("newPassword", newPassword),
                                                includeAuth = false,
                                            )
                                            loading = false
                                            isError = !resp.ok
                                            message = if (resp.ok) {
                                                mode = AuthMode.LOGIN
                                                "Password reset successfully. Please sign in."
                                            } else resp.errorMessage
                                        }
                                    },
                                )
                            }
                        }
                    }
                }

                if (!message.isNullOrBlank()) {
                    Spacer(Modifier.height(10.dp))
                    Text(
                        message!!,
                        color = if (isError) LuxoraRose else LuxoraEmerald,
                        style = MaterialTheme.typography.bodyMedium,
                        textAlign = TextAlign.Center,
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
            }

            Spacer(Modifier.height(12.dp))
            TextButton(onClick = { showServerCfg = !showServerCfg }) {
                Icon(Icons.Rounded.SettingsEthernet, contentDescription = null, modifier = Modifier.size(16.dp), tint = glass.textSecondary)
                Spacer(Modifier.width(6.dp))
                Text("${s.serverUrl}: ${store.baseUrl}", style = MaterialTheme.typography.labelSmall, color = glass.textSecondary)
            }
            if (showServerCfg) {
                GlassCard(modifier = Modifier.fillMaxWidth()) {
                    GlassTextField(serverUrl, { serverUrl = it }, s.serverUrl)
                    Spacer(Modifier.height(8.dp))
                    ShinyGlassButton(
                        text = s.save,
                        modifier = Modifier.fillMaxWidth(),
                        onClick = {
                            store.baseUrl = serverUrl.trim()
                            showServerCfg = false
                            Toast.makeText(ctx, "Saved backend URL", Toast.LENGTH_SHORT).show()
                        },
                    )
                }
            }
        }
    }
}

@Composable
private fun PublicMainShell(
    store: SecurePrefsStore,
    api: LuxoraApiClient,
    lang: String,
    darkTheme: Boolean,
    initialVerifyToken: String?,
    onChangeLang: (String) -> Unit,
    onToggleTheme: () -> Unit,
    onLoggedOut: () -> Unit,
) {
    val s = LocalLuxoraStrings.current
    val glass = LocalLuxoraGlass.current
    val scope = rememberCoroutineScope()
    val ctx = LocalContext.current

    var tab by remember { mutableStateOf(PublicTab.HOME) }
    var moreSub by remember { mutableStateOf(MoreSubPage.MENU) }
    var me by remember { mutableStateOf<JSONObject?>(null) }
    var wallet by remember { mutableStateOf<JSONObject?>(null) }
    var ledger by remember { mutableStateOf(JSONArray()) }
    var deposits by remember { mutableStateOf(JSONArray()) }
    var withdrawals by remember { mutableStateOf(JSONArray()) }
    var destinations by remember { mutableStateOf(JSONArray()) }
    var payAccounts by remember { mutableStateOf(JSONArray()) }
    var referrals by remember { mutableStateOf<JSONObject?>(null) }
    var notifications by remember { mutableStateOf(JSONArray()) }
    var tickets by remember { mutableStateOf(JSONArray()) }
    var pendingVerifyToken by remember { mutableStateOf(initialVerifyToken) }
    var refreshing by remember { mutableStateOf(false) }

    fun refreshAll() {
        refreshing = true
        scope.launch {
            val meR = api.get("/api/v1/public/me")
            if (meR.statusCode == 401 || meR.statusCode == 403) {
                onLoggedOut()
                return@launch
            }
            if (meR.ok) {
                me = meR.json.optJSONObject("user")
                wallet = meR.json.optJSONObject("wallet")
            }
            api.get("/api/v1/public/wallet").takeIf { it.ok }?.let {
                wallet = it.json.optJSONObject("summary") ?: wallet
                ledger = it.json.optJSONArray("transactions") ?: JSONArray()
            }
            api.get("/api/v1/public/deposits").takeIf { it.ok }?.let {
                deposits = it.json.optJSONArray("items") ?: JSONArray()
            }
            api.get("/api/v1/public/withdrawals").takeIf { it.ok }?.let {
                withdrawals = it.json.optJSONArray("items") ?: JSONArray()
            }
            api.get("/api/v1/public/withdrawal-destinations").takeIf { it.ok }?.let {
                destinations = it.json.optJSONArray("items") ?: JSONArray()
            }
            api.get("/api/v1/public/payment-instructions").takeIf { it.ok }?.let {
                payAccounts = it.json.optJSONArray("accounts") ?: JSONArray()
            }
            api.get("/api/v1/public/referrals").takeIf { it.ok }?.let {
                referrals = it.json
            }
            api.get("/api/v1/public/notifications").takeIf { it.ok }?.let {
                notifications = it.json.optJSONArray("items") ?: JSONArray()
            }
            api.get("/api/v1/public/support").takeIf { it.ok }?.let {
                tickets = it.json.optJSONArray("items") ?: JSONArray()
            }
            refreshing = false
        }
    }

    LaunchedEffect(Unit) { refreshAll() }

    Scaffold(
        containerColor = Color.Transparent,
        bottomBar = {
            NavigationBar(
                containerColor = if (glass.isDark) Color(0xE6091022) else Color(0xF0FFFFFF),
            ) {
                val labels = mapOf(
                    PublicTab.HOME to s.home,
                    PublicTab.WALLET to s.wallet,
                    PublicTab.DEPOSIT to s.deposit,
                    PublicTab.WITHDRAW to s.withdraw,
                    PublicTab.MORE to s.settings,
                )
                PublicTab.entries.forEach { item ->
                    NavigationBarItem(
                        selected = tab == item,
                        onClick = {
                            tab = item
                            if (item == PublicTab.MORE) moreSub = MoreSubPage.MENU
                        },
                        icon = { Icon(item.icon, contentDescription = labels[item]) },
                        label = { Text(labels[item] ?: "", maxLines = 1, style = MaterialTheme.typography.labelSmall) },
                    )
                }
            }
        },
    ) { innerPadding ->
        WaterGlassBackground(modifier = Modifier.padding(innerPadding)) {
            Column(modifier = Modifier.fillMaxSize()) {
                // Header
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 16.dp, vertical = 12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    LuxoraBrandMark(size = 38.dp)
                    Spacer(Modifier.width(10.dp))
                    Column(modifier = Modifier.weight(1f)) {
                        Text("LUXORA PAY", style = MaterialTheme.typography.titleLarge, color = glass.textPrimary)
                        val uid = me?.optString("uid10").orEmpty()
                        if (uid.isNotBlank()) {
                            Text("UID: $uid", style = MaterialTheme.typography.labelSmall, color = glass.accentPrimary)
                        }
                    }
                    IconButton(onClick = { refreshAll() }) {
                        if (refreshing) CircularProgressIndicator(modifier = Modifier.size(18.dp), strokeWidth = 2.dp, color = glass.accentPrimary)
                        else Icon(Icons.Rounded.Refresh, contentDescription = s.refresh, tint = glass.accentPrimary)
                    }
                }

                Crossfade(targetState = tab, modifier = Modifier.weight(1f), label = "publicTab") { active ->
                    when (active) {
                        PublicTab.HOME -> PublicHomeTab(
                            me = me,
                            wallet = wallet,
                            ledger = ledger,
                            verifyToken = pendingVerifyToken,
                            onVerifyEmail = { tok ->
                                scope.launch {
                                    val r = api.get("/api/v1/public/auth/verify-email?token=$tok", includeAuth = false)
                                    Toast.makeText(ctx, if (r.ok) "Email verified!" else r.errorMessage, Toast.LENGTH_SHORT).show()
                                    if (r.ok) { pendingVerifyToken = null; refreshAll() }
                                }
                            },
                            onNavigate = { target -> tab = target },
                            onOpenReferrals = { tab = PublicTab.MORE; moreSub = MoreSubPage.REFERRALS },
                            onOpenAlerts = { tab = PublicTab.MORE; moreSub = MoreSubPage.NOTIFICATIONS },
                        )
                        PublicTab.WALLET -> PublicWalletTab(wallet, ledger)
                        PublicTab.DEPOSIT -> PublicDepositTab(api, payAccounts, deposits, onUpdated = { refreshAll() })
                        PublicTab.WITHDRAW -> PublicWithdrawTab(api, wallet, destinations, withdrawals, onUpdated = { refreshAll() })
                        PublicTab.MORE -> PublicMoreTab(
                            store = store,
                            api = api,
                            subPage = moreSub,
                            onSubPage = { moreSub = it },
                            me = me,
                            referrals = referrals,
                            notifications = notifications,
                            tickets = tickets,
                            lang = lang,
                            darkTheme = darkTheme,
                            onChangeLang = onChangeLang,
                            onToggleTheme = onToggleTheme,
                            onUpdated = { refreshAll() },
                            onLogout = {
                                scope.launch {
                                    api.post("/api/v1/public/auth/logout")
                                    onLoggedOut()
                                }
                            },
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun PublicHomeTab(
    me: JSONObject?,
    wallet: JSONObject?,
    ledger: JSONArray,
    verifyToken: String?,
    onVerifyEmail: (String) -> Unit,
    onNavigate: (PublicTab) -> Unit,
    onOpenReferrals: () -> Unit,
    onOpenAlerts: () -> Unit,
) {
    val s = LocalLuxoraStrings.current
    val glass = LocalLuxoraGlass.current
    val available = wallet?.optLong("availablePaise") ?: 0L
    val pendingDep = wallet?.optLong("pendingDepositPaise") ?: 0L
    val pendingWd = wallet?.optLong("pendingWithdrawalPaise") ?: 0L
    val rewards = wallet?.optLong("eligibleRewardsPaise") ?: 0L
    val emailVerified = me?.optBoolean("emailVerified") ?: false

    LazyColumn(
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        item { SandboxBanner(s.sandboxNotice) }
        if (!emailVerified && verifyToken != null) {
            item {
                GlassCard(rgbBorder = true) {
                    Text("Verify your email via secure link", style = MaterialTheme.typography.titleMedium, color = LuxoraAmber)
                    Spacer(Modifier.height(4.dp))
                    Text("No OTP needed. Confirm your sandbox verification link to activate rewards.", style = MaterialTheme.typography.bodyMedium, color = glass.textSecondary)
                    Spacer(Modifier.height(10.dp))
                    ShinyGlassButton("Confirm Email Link", onClick = { onVerifyEmail(verifyToken) }, modifier = Modifier.fillMaxWidth())
                }
            }
        }
        item {
            GlassCard(rgbBorder = true, padding = PaddingValues(20.dp)) {
                Text(
                    "Hello, ${me?.optString("fullName").orEmpty().ifBlank { "Member" }}",
                    style = MaterialTheme.typography.labelMedium,
                    color = glass.textSecondary,
                )
                Spacer(Modifier.height(4.dp))
                Text(s.availableBalance, style = MaterialTheme.typography.bodyMedium, color = glass.accentPrimary)
                Spacer(Modifier.height(4.dp))
                AnimatedInrBalance(paise = available, fontSizeSp = 34)
                Spacer(Modifier.height(16.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    ShinyGlassButton(
                        s.deposit,
                        onClick = { onNavigate(PublicTab.DEPOSIT) },
                        icon = Icons.Rounded.Add,
                        modifier = Modifier.weight(1f),
                    )
                    GlassOutlinedButton(
                        s.withdraw,
                        onClick = { onNavigate(PublicTab.WITHDRAW) },
                        icon = Icons.Rounded.ArrowUpward,
                        modifier = Modifier.weight(1f),
                    )
                }
            }
        }
        item {
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                MetricTile(s.pendingDeposit, formatInrFromPaise(pendingDep), Modifier.weight(1f), LuxoraAmber)
                MetricTile(s.pendingWithdrawal, formatInrFromPaise(pendingWd), Modifier.weight(1f), LuxoraSoftViolet)
            }
        }
        item {
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                GlassCard(modifier = Modifier.weight(1f), onClick = onOpenReferrals) {
                    Icon(Icons.Rounded.CardGiftcard, contentDescription = null, tint = LuxoraCyan)
                    Spacer(Modifier.height(6.dp))
                    Text(s.referrals, style = MaterialTheme.typography.titleMedium, color = glass.textPrimary)
                    Text(formatInrFromPaise(rewards), style = MaterialTheme.typography.labelMedium, color = LuxoraEmerald)
                }
                GlassCard(modifier = Modifier.weight(1f), onClick = onOpenAlerts) {
                    Icon(Icons.Rounded.Notifications, contentDescription = null, tint = LuxoraPurple)
                    Spacer(Modifier.height(6.dp))
                    Text(s.notifications, style = MaterialTheme.typography.titleMedium, color = glass.textPrimary)
                    Text("Live status alerts", style = MaterialTheme.typography.labelMedium, color = glass.textSecondary)
                }
            }
        }
        item {
            Text(s.transactionHistory, style = MaterialTheme.typography.titleLarge, color = glass.textPrimary)
        }
        if (ledger.length() == 0) {
            item {
                GlassCard {
                    Text("No ledger transactions yet. Make a sandbox deposit to test real double-entry INR accounting.", color = glass.textSecondary, style = MaterialTheme.typography.bodyMedium)
                }
            }
        } else {
            val count = minOf(ledger.length(), 8)
            items((0 until count).map { ledger.getJSONObject(it) }) { tx ->
                LedgerTxRow(tx)
            }
        }
    }
}

@Composable
private fun LedgerTxRow(tx: JSONObject) {
    val glass = LocalLuxoraGlass.current
    val side = tx.optString("entrySide")
    val isCredit = side == "CREDIT"
    val amount = tx.optLong("amountPaise")
    GlassCard(padding = PaddingValues(14.dp), cornerRadius = 16.dp) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Icon(
                if (isCredit) Icons.Rounded.SouthWest else Icons.Rounded.NorthEast,
                contentDescription = null,
                tint = if (isCredit) LuxoraEmerald else LuxoraRose,
                modifier = Modifier.size(22.dp),
            )
            Spacer(Modifier.width(10.dp))
            Column(modifier = Modifier.weight(1f)) {
                Text(tx.optString("txType").replace("_", " "), style = MaterialTheme.typography.labelLarge, color = glass.textPrimary)
                Text(tx.optString("referenceCode") + " • " + shortDate(tx.optString("createdAt")), style = MaterialTheme.typography.labelSmall, color = glass.textSecondary)
            }
            Text(
                (if (isCredit) "+" else "-") + formatInrFromPaise(amount),
                style = MaterialTheme.typography.titleMedium,
                fontWeight = FontWeight.Bold,
                color = if (isCredit) LuxoraEmerald else LuxoraRose,
            )
        }
    }
}

@Composable
private fun PublicWalletTab(wallet: JSONObject?, ledger: JSONArray) {
    val s = LocalLuxoraStrings.current
    val glass = LocalLuxoraGlass.current
    LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        item {
            GlassCard(rgbBorder = true) {
                Text(s.availableBalance, style = MaterialTheme.typography.bodyMedium, color = glass.accentPrimary)
                AnimatedInrBalance(wallet?.optLong("availablePaise") ?: 0L, fontSizeSp = 32)
                Spacer(Modifier.height(6.dp))
                Text("Real double-entry INR ledger • 100% server-calculated", style = MaterialTheme.typography.labelSmall, color = glass.textSecondary)
            }
        }
        item {
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                MetricTile(s.pendingDeposit, formatInrFromPaise(wallet?.optLong("pendingDepositPaise") ?: 0L), Modifier.weight(1f), LuxoraAmber)
                MetricTile(s.pendingWithdrawal, formatInrFromPaise(wallet?.optLong("pendingWithdrawalPaise") ?: 0L), Modifier.weight(1f), LuxoraSoftViolet)
            }
        }
        item {
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                MetricTile(s.totalDeposits, formatInrFromPaise(wallet?.optLong("totalApprovedDepositsPaise") ?: 0L), Modifier.weight(1f), LuxoraEmerald)
                MetricTile(s.totalWithdrawals, formatInrFromPaise(wallet?.optLong("totalCompletedWithdrawalsPaise") ?: 0L), Modifier.weight(1f), LuxoraCyan)
            }
        }
        item { MetricTile(s.eligibleRewards, formatInrFromPaise(wallet?.optLong("eligibleRewardsPaise") ?: 0L), Modifier.fillMaxWidth(), LuxoraGold) }
        item { Text(s.transactionHistory, style = MaterialTheme.typography.titleLarge, color = glass.textPrimary) }
        items((0 until ledger.length()).map { ledger.getJSONObject(it) }) { LedgerTxRow(it) }
    }
}

@Composable
private fun PublicDepositTab(
    api: LuxoraApiClient,
    payAccounts: JSONArray,
    deposits: JSONArray,
    onUpdated: () -> Unit,
) {
    val s = LocalLuxoraStrings.current
    val glass = LocalLuxoraGlass.current
    val scope = rememberCoroutineScope()
    val ctx = LocalContext.current
    var amountText by remember { mutableStateOf("500") }
    var paymentMode by remember { mutableStateOf("SANDBOX_GATEWAY") }
    var activeDepId by remember { mutableStateOf<String?>(null) }
    var utrInput by remember { mutableStateOf("") }
    var loading by remember { mutableStateOf(false) }

    val defaultAcct = if (payAccounts.length() > 0) payAccounts.getJSONObject(0) else null

    LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        item { SandboxBanner(s.sandboxNotice) }
        if (defaultAcct != null) {
            item {
                GlassCard(rgbBorder = true) {
                    Text("Active Payment Instructions", style = MaterialTheme.typography.titleLarge, color = glass.textPrimary)
                    Spacer(Modifier.height(6.dp))
                    Text(defaultAcct.optString("accountHolderName"), style = MaterialTheme.typography.labelLarge, color = glass.accentPrimary)
                    Text("UPI ID: ${defaultAcct.optString("businessUpiId")}", style = MaterialTheme.typography.bodyMedium, color = glass.textPrimary)
                    Text("Bank: ${defaultAcct.optString("bankName")} • IFSC: ${defaultAcct.optString("ifscCode")}", style = MaterialTheme.typography.labelSmall, color = glass.textSecondary)
                    Spacer(Modifier.height(10.dp))
                    val qr = defaultAcct.optString("upiQrPayload")
                    if (qr.isNotBlank()) {
                        Box(modifier = Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
                            QrCodeImage(payload = qr)
                        }
                    }
                }
            }
        }
        item {
            GlassCard {
                Text("Create Deposit Request (₹)", style = MaterialTheme.typography.titleMedium, color = glass.textPrimary)
                Spacer(Modifier.height(8.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    listOf("100", "500", "1000", "2500").forEach { preset ->
                        FilterChip(selected = amountText == preset, onClick = { amountText = preset }, label = { Text("₹$preset") })
                    }
                }
                Spacer(Modifier.height(8.dp))
                GlassTextField(amountText, { amountText = it }, "Amount (INR)", leadingIcon = Icons.Rounded.CurrencyRupee, keyboardType = KeyboardType.Decimal)
                Spacer(Modifier.height(8.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    FilterChip(selected = paymentMode == "SANDBOX_GATEWAY", onClick = { paymentMode = "SANDBOX_GATEWAY" }, label = { Text("Sandbox Gateway") })
                    FilterChip(selected = paymentMode == "UPI_INTENT", onClick = { paymentMode = "UPI_INTENT" }, label = { Text("UPI + UTR") })
                }
                Spacer(Modifier.height(10.dp))
                ShinyGlassButton(
                    text = "Initiate Deposit",
                    loading = loading,
                    modifier = Modifier.fillMaxWidth(),
                    onClick = {
                        val paise = parseInrToPaise(amountText)
                        if (paise == null) {
                            Toast.makeText(ctx, "Enter valid INR amount", Toast.LENGTH_SHORT).show()
                            return@ShinyGlassButton
                        }
                        loading = true
                        scope.launch {
                            val r = api.post(
                                "/api/v1/public/deposits",
                                JSONObject().put("amountPaise", paise).put("paymentMode", paymentMode),
                            )
                            loading = false
                            if (r.ok) {
                                activeDepId = r.json.optJSONObject("deposit")?.optString("id")
                                Toast.makeText(ctx, "Deposit created: ${r.json.optJSONObject("deposit")?.optString("requestCode")}", Toast.LENGTH_SHORT).show()
                                onUpdated()
                            } else Toast.makeText(ctx, r.errorMessage, Toast.LENGTH_LONG).show()
                        }
                    },
                )
            }
        }
        if (activeDepId != null) {
            item {
                GlassCard(rgbBorder = true) {
                    Text("Complete Verification", style = MaterialTheme.typography.titleMedium, color = LuxoraCyan)
                    Spacer(Modifier.height(8.dp))
                    if (paymentMode == "SANDBOX_GATEWAY") {
                        ShinyGlassButton(
                            "Verify Sandbox Payment Now",
                            colors = listOf(LuxoraEmerald, LuxoraCyan),
                            modifier = Modifier.fillMaxWidth(),
                            onClick = {
                                scope.launch {
                                    val r = api.post("/api/v1/public/deposits/$activeDepId/sandbox-verify")
                                    Toast.makeText(ctx, if (r.ok) "Deposit credited to wallet!" else r.errorMessage, Toast.LENGTH_LONG).show()
                                    if (r.ok) { activeDepId = null; onUpdated() }
                                }
                            },
                        )
                    } else {
                        GlassTextField(utrInput, { utrInput = it }, "UTR / Transaction Reference")
                        Spacer(Modifier.height(8.dp))
                        ShinyGlassButton(
                            "Submit Reference for Verification",
                            modifier = Modifier.fillMaxWidth(),
                            onClick = {
                                scope.launch {
                                    val r = api.post(
                                        "/api/v1/public/deposits/$activeDepId/submit-reference",
                                        JSONObject().put("utrReference", utrInput.trim()),
                                    )
                                    Toast.makeText(ctx, if (r.ok) "Submitted for admin verification!" else r.errorMessage, Toast.LENGTH_LONG).show()
                                    if (r.ok) { activeDepId = null; utrInput = ""; onUpdated() }
                                }
                            },
                        )
                    }
                }
            }
        }
        item { Text("Deposit History", style = MaterialTheme.typography.titleLarge, color = glass.textPrimary) }
        items((0 until deposits.length()).map { deposits.getJSONObject(it) }) { d ->
            GlassCard(padding = PaddingValues(14.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text("${d.optString("requestCode")} • ${formatInrFromPaise(d.optLong("amountPaise"))}", style = MaterialTheme.typography.titleMedium, color = glass.textPrimary)
                        Text("${d.optString("paymentMode")} • UTR: ${d.optString("utrReference").ifBlank { "-" }}", style = MaterialTheme.typography.labelSmall, color = glass.textSecondary)
                        Text(shortDate(d.optString("createdAt")), style = MaterialTheme.typography.labelSmall, color = glass.textSecondary)
                    }
                    StatusBadge(d.optString("status"))
                }
            }
        }
    }
}

@Composable
private fun PublicWithdrawTab(
    api: LuxoraApiClient,
    wallet: JSONObject?,
    destinations: JSONArray,
    withdrawals: JSONArray,
    onUpdated: () -> Unit,
) {
    val s = LocalLuxoraStrings.current
    val glass = LocalLuxoraGlass.current
    val scope = rememberCoroutineScope()
    val ctx = LocalContext.current
    var showAddDest by remember { mutableStateOf(false) }
    var destType by remember { mutableStateOf("UPI") }
    var holderName by remember { mutableStateOf("") }
    var upiId by remember { mutableStateOf("") }
    var bankName by remember { mutableStateOf("") }
    var acctNum by remember { mutableStateOf("") }
    var ifsc by remember { mutableStateOf("") }
    var selectedDestId by remember { mutableStateOf<String?>(null) }
    var amountText by remember { mutableStateOf("") }

    LaunchedEffect(destinations.length()) {
        if (selectedDestId == null && destinations.length() > 0) {
            selectedDestId = destinations.getJSONObject(0).optString("id")
        }
    }

    LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        item {
            GlassCard(rgbBorder = true) {
                Text(s.availableBalance, style = MaterialTheme.typography.labelMedium, color = glass.textSecondary)
                AnimatedInrBalance(wallet?.optLong("availablePaise") ?: 0L, fontSizeSp = 28)
            }
        }
        item {
            Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text("Payout Destinations", style = MaterialTheme.typography.titleMedium, color = glass.textPrimary, modifier = Modifier.weight(1f))
                TextButton(onClick = { showAddDest = !showAddDest }) {
                    Text(if (showAddDest) "Close" else "+ Add Bank / UPI", color = glass.accentPrimary)
                }
            }
        }
        if (showAddDest) {
            item {
                GlassCard {
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        FilterChip(selected = destType == "UPI", onClick = { destType = "UPI" }, label = { Text("UPI ID") })
                        FilterChip(selected = destType == "BANK", onClick = { destType = "BANK" }, label = { Text("Bank Account") })
                    }
                    Spacer(Modifier.height(8.dp))
                    GlassTextField(holderName, { holderName = it }, "Account Holder Name")
                    Spacer(Modifier.height(8.dp))
                    if (destType == "UPI") {
                        GlassTextField(upiId, { upiId = it }, "UPI ID (e.g. name@okaxis)")
                    } else {
                        GlassTextField(bankName, { bankName = it }, "Bank Name")
                        Spacer(Modifier.height(8.dp))
                        GlassTextField(acctNum, { acctNum = it }, "Account Number", keyboardType = KeyboardType.Number)
                        Spacer(Modifier.height(8.dp))
                        GlassTextField(ifsc, { ifsc = it.uppercase() }, "IFSC Code (e.g. HDFC0001234)")
                    }
                    Spacer(Modifier.height(10.dp))
                    ShinyGlassButton(
                        "Save Destination",
                        modifier = Modifier.fillMaxWidth(),
                        onClick = {
                            scope.launch {
                                val body = JSONObject().put("destinationType", destType).put("accountHolderName", holderName.trim())
                                if (destType == "UPI") body.put("upiId", upiId.trim())
                                else body.put("bankName", bankName.trim()).put("accountNumber", acctNum.trim()).put("ifscCode", ifsc.trim().uppercase())
                                val r = api.post("/api/v1/public/withdrawal-destinations", body)
                                Toast.makeText(ctx, if (r.ok) "Destination added (masked & encrypted)" else r.errorMessage, Toast.LENGTH_LONG).show()
                                if (r.ok) { showAddDest = false; holderName = ""; upiId = ""; bankName = ""; acctNum = ""; ifsc = ""; onUpdated() }
                            }
                        },
                    )
                }
            }
        }
        items((0 until destinations.length()).map { destinations.getJSONObject(it) }) { d ->
            val id = d.optString("id")
            GlassCard(
                rgbBorder = selectedDestId == id,
                padding = PaddingValues(14.dp),
                onClick = { selectedDestId = id },
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(if (d.optString("destinationType") == "UPI") Icons.Rounded.QrCode2 else Icons.Rounded.AccountBalance, contentDescription = null, tint = glass.accentPrimary)
                    Spacer(Modifier.width(10.dp))
                    Column(modifier = Modifier.weight(1f)) {
                        Text(d.optString("accountHolderName"), style = MaterialTheme.typography.titleMedium, color = glass.textPrimary)
                        val detail = if (d.optString("destinationType") == "UPI") d.optString("upiIdMasked") else "${d.optString("bankName")} • ${d.optString("maskedAccountNumber")}"
                        Text(detail, style = MaterialTheme.typography.labelSmall, color = glass.textSecondary)
                    }
                    StatusBadge(if (d.optBoolean("isVerified")) "VERIFIED" else "PENDING")
                }
            }
        }
        item {
            GlassCard {
                Text("Request Withdrawal", style = MaterialTheme.typography.titleMedium, color = glass.textPrimary)
                Spacer(Modifier.height(8.dp))
                GlassTextField(amountText, { amountText = it }, "Amount (INR)", leadingIcon = Icons.Rounded.CurrencyRupee, keyboardType = KeyboardType.Decimal)
                Spacer(Modifier.height(10.dp))
                ShinyGlassButton(
                    "Submit Withdrawal Request",
                    modifier = Modifier.fillMaxWidth(),
                    enabled = selectedDestId != null,
                    onClick = {
                        val paise = parseInrToPaise(amountText)
                        if (paise == null || selectedDestId == null) {
                            Toast.makeText(ctx, "Select destination & valid amount", Toast.LENGTH_SHORT).show()
                            return@ShinyGlassButton
                        }
                        scope.launch {
                            val r = api.post("/api/v1/public/withdrawals", JSONObject().put("amountPaise", paise).put("destinationId", selectedDestId))
                            Toast.makeText(ctx, if (r.ok) "Withdrawal submitted!" else r.errorMessage, Toast.LENGTH_LONG).show()
                            if (r.ok) { amountText = ""; onUpdated() }
                        }
                    },
                )
            }
        }
        item { Text("Withdrawal History", style = MaterialTheme.typography.titleLarge, color = glass.textPrimary) }
        items((0 until withdrawals.length()).map { withdrawals.getJSONObject(it) }) { w ->
            GlassCard(padding = PaddingValues(14.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text("${w.optString("requestCode")} • ${formatInrFromPaise(w.optLong("grossAmountPaise"))}", style = MaterialTheme.typography.titleMedium, color = glass.textPrimary)
                        Text("Net: ${formatInrFromPaise(w.optLong("netAmountPaise"))} • Ref: ${w.optString("payoutReference").ifBlank { "Pending payout" }}", style = MaterialTheme.typography.labelSmall, color = glass.textSecondary)
                        Text(shortDate(w.optString("createdAt")), style = MaterialTheme.typography.labelSmall, color = glass.textSecondary)
                    }
                    StatusBadge(w.optString("status"))
                }
            }
        }
    }
}

@Composable
private fun PublicMoreTab(
    store: SecurePrefsStore,
    api: LuxoraApiClient,
    subPage: MoreSubPage,
    onSubPage: (MoreSubPage) -> Unit,
    me: JSONObject?,
    referrals: JSONObject?,
    notifications: JSONArray,
    tickets: JSONArray,
    lang: String,
    darkTheme: Boolean,
    onChangeLang: (String) -> Unit,
    onToggleTheme: () -> Unit,
    onUpdated: () -> Unit,
    onLogout: () -> Unit,
) {
    val s = LocalLuxoraStrings.current
    val glass = LocalLuxoraGlass.current
    val scope = rememberCoroutineScope()
    val ctx = LocalContext.current

    Column(modifier = Modifier.fillMaxSize()) {
        if (subPage != MoreSubPage.MENU) {
            TextButton(onClick = { onSubPage(MoreSubPage.MENU) }, modifier = Modifier.padding(horizontal = 8.dp)) {
                Icon(Icons.Rounded.ArrowBack, contentDescription = null, tint = glass.accentPrimary)
                Spacer(Modifier.width(6.dp))
                Text("Back", color = glass.accentPrimary)
            }
        }
        when (subPage) {
            MoreSubPage.MENU -> LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                item {
                    GlassCard(rgbBorder = true) {
                        Text(me?.optString("fullName").orEmpty(), style = MaterialTheme.typography.titleLarge, color = glass.textPrimary)
                        Text(me?.optString("email").orEmpty(), style = MaterialTheme.typography.bodyMedium, color = glass.textSecondary)
                        Text("UID: ${me?.optString("uid10").orEmpty()}", style = MaterialTheme.typography.labelMedium, color = glass.accentPrimary)
                    }
                }
                item { MenuRow(Icons.Rounded.CardGiftcard, s.referrals, "Code, link & compliant rewards") { onSubPage(MoreSubPage.REFERRALS) } }
                item { MenuRow(Icons.Rounded.Notifications, s.notifications, "${notifications.length()} alerts") { onSubPage(MoreSubPage.NOTIFICATIONS) } }
                item { MenuRow(Icons.Rounded.SupportAgent, s.support, "Create & track support tickets") { onSubPage(MoreSubPage.SUPPORT) } }
                item { MenuRow(Icons.Rounded.Settings, s.settings, "Language (EN/HI/BN), Theme, Server") { onSubPage(MoreSubPage.SETTINGS) } }
                item {
                    ShinyGlassButton(s.logout, onClick = onLogout, icon = Icons.Rounded.Logout, colors = listOf(LuxoraRose, Color(0xFF9F1239)), modifier = Modifier.fillMaxWidth())
                }
            }
            MoreSubPage.REFERRALS -> LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                item {
                    GlassCard(rgbBorder = true) {
                        Text("Referral Code", style = MaterialTheme.typography.labelMedium, color = glass.textSecondary)
                        Text(referrals?.optString("referralCode").orEmpty(), style = MaterialTheme.typography.headlineLarge, color = glass.accentPrimary)
                        Spacer(Modifier.height(6.dp))
                        Text(referrals?.optString("referralLink").orEmpty(), style = MaterialTheme.typography.labelSmall, color = glass.textSecondary)
                        Spacer(Modifier.height(10.dp))
                        GlassOutlinedButton(
                            "Copy Referral Link",
                            icon = Icons.Rounded.ContentCopy,
                            modifier = Modifier.fillMaxWidth(),
                            onClick = {
                                val cm = ctx.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                                cm.setPrimaryClip(ClipData.newPlainText("LUXORA Referral", referrals?.optString("referralLink").orEmpty()))
                                Toast.makeText(ctx, "Referral link copied", Toast.LENGTH_SHORT).show()
                            },
                        )
                    }
                }
                item {
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        MetricTile("Total Referrals", "${referrals?.optInt("totalReferralCount") ?: 0}", Modifier.weight(1f))
                        MetricTile("Eligible Rewards", formatInrFromPaise(referrals?.optLong("eligibleRewardsPaise") ?: 0L), Modifier.weight(1f), LuxoraEmerald)
                    }
                }
                item {
                    ShinyGlassButton(
                        "Claim Eligible Rewards",
                        modifier = Modifier.fillMaxWidth(),
                        enabled = (referrals?.optLong("eligibleRewardsPaise") ?: 0L) > 0L,
                        onClick = {
                            scope.launch {
                                val r = api.post("/api/v1/public/referrals/claim")
                                Toast.makeText(ctx, if (r.ok) "Rewards transferred to available balance!" else r.errorMessage, Toast.LENGTH_LONG).show()
                                if (r.ok) onUpdated()
                            }
                        },
                    )
                }
                item {
                    GlassCard {
                        Text("Transparency & Compliance", style = MaterialTheme.typography.titleMedium, color = LuxoraAmber)
                        Spacer(Modifier.height(4.dp))
                        Text(referrals?.optString("complianceNotice").orEmpty(), style = MaterialTheme.typography.bodyMedium, color = glass.textSecondary)
                    }
                }
                val hist = referrals?.optJSONArray("history") ?: JSONArray()
                items((0 until hist.length()).map { hist.getJSONObject(it) }) { h ->
                    GlassCard(padding = PaddingValues(12.dp)) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Column(modifier = Modifier.weight(1f)) {
                                Text(h.optString("referredName") + " (${h.optString("referredUid10")})", style = MaterialTheme.typography.labelLarge, color = glass.textPrimary)
                                Text(formatInrFromPaise(h.optLong("rewardPaise")), style = MaterialTheme.typography.labelSmall, color = LuxoraEmerald)
                            }
                            StatusBadge(h.optString("status"))
                        }
                    }
                }
            }
            MoreSubPage.NOTIFICATIONS -> LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                items((0 until notifications.length()).map { notifications.getJSONObject(it) }) { n ->
                    GlassCard(padding = PaddingValues(14.dp)) {
                        Text(n.optString("title"), style = MaterialTheme.typography.titleMedium, color = glass.textPrimary)
                        Spacer(Modifier.height(4.dp))
                        Text(n.optString("body"), style = MaterialTheme.typography.bodyMedium, color = glass.textSecondary)
                        Text(shortDate(n.optString("createdAt")), style = MaterialTheme.typography.labelSmall, color = glass.accentPrimary)
                    }
                }
            }
            MoreSubPage.SUPPORT -> {
                var subject by remember { mutableStateOf("") }
                var msg by remember { mutableStateOf("") }
                LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    item {
                        GlassCard {
                            Text("New Support Ticket", style = MaterialTheme.typography.titleMedium, color = glass.textPrimary)
                            Spacer(Modifier.height(8.dp))
                            GlassTextField(subject, { subject = it }, "Subject")
                            Spacer(Modifier.height(8.dp))
                            GlassTextField(msg, { msg = it }, "Describe your issue", singleLine = false)
                            Spacer(Modifier.height(10.dp))
                            ShinyGlassButton("Submit Ticket", modifier = Modifier.fillMaxWidth(), onClick = {
                                scope.launch {
                                    val r = api.post("/api/v1/public/support", JSONObject().put("subject", subject.trim()).put("message", msg.trim()))
                                    Toast.makeText(ctx, if (r.ok) "Ticket created!" else r.errorMessage, Toast.LENGTH_SHORT).show()
                                    if (r.ok) { subject = ""; msg = ""; onUpdated() }
                                }
                            })
                        }
                    }
                    items((0 until tickets.length()).map { tickets.getJSONObject(it) }) { t ->
                        GlassCard(padding = PaddingValues(14.dp)) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(t.optString("subject"), style = MaterialTheme.typography.titleMedium, color = glass.textPrimary)
                                    Text("${t.optString("ticketCode")} • ${shortDate(t.optString("createdAt"))}", style = MaterialTheme.typography.labelSmall, color = glass.textSecondary)
                                }
                                StatusBadge(t.optString("status"))
                            }
                            if (t.optString("adminReply").isNotBlank()) {
                                Spacer(Modifier.height(6.dp))
                                Text("Reply: ${t.optString("adminReply")}", style = MaterialTheme.typography.bodyMedium, color = LuxoraCyan)
                            }
                        }
                    }
                }
            }
            MoreSubPage.SETTINGS -> {
                var srvUrl by remember { mutableStateOf(store.baseUrl) }
                Column(modifier = Modifier.verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    GlassCard {
                        Text(s.language, style = MaterialTheme.typography.titleMedium, color = glass.textPrimary)
                        Spacer(Modifier.height(8.dp))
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
                        GlassTextField(srvUrl, { srvUrl = it }, s.serverUrl)
                        Spacer(Modifier.height(8.dp))
                        ShinyGlassButton(s.save, modifier = Modifier.fillMaxWidth(), onClick = {
                            store.baseUrl = srvUrl.trim()
                            Toast.makeText(ctx, "Saved backend URL", Toast.LENGTH_SHORT).show()
                        })
                    }
                }
            }
        }
    }
}

@Composable
private fun MenuRow(icon: ImageVector, title: String, subtitle: String, onClick: () -> Unit) {
    val glass = LocalLuxoraGlass.current
    GlassCard(padding = PaddingValues(14.dp), onClick = onClick) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Icon(icon, contentDescription = null, tint = glass.accentPrimary, modifier = Modifier.size(24.dp))
            Spacer(Modifier.width(12.dp))
            Column(modifier = Modifier.weight(1f)) {
                Text(title, style = MaterialTheme.typography.titleMedium, color = glass.textPrimary)
                Text(subtitle, style = MaterialTheme.typography.labelSmall, color = glass.textSecondary)
            }
            Icon(Icons.Rounded.ChevronRight, contentDescription = null, tint = glass.textSecondary)
        }
    }
}
