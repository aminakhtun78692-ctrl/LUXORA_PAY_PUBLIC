package com.luxorapay.core

import android.graphics.Bitmap
import android.graphics.Color as AndroidColor
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.animateIntAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Visibility
import androidx.compose.material.icons.rounded.VisibilityOff
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.google.zxing.BarcodeFormat
import com.google.zxing.qrcode.QRCodeWriter
import kotlinx.coroutines.delay

@Composable
fun WaterGlassBackground(
    modifier: Modifier = Modifier,
    content: @Composable BoxScope.() -> Unit,
) {
    val glass = LocalLuxoraGlass.current
    val inf = rememberInfiniteTransition(label = "bgGlow")
    val drift by inf.animateFloat(
        initialValue = 0f,
        targetValue = 1f,
        animationSpec = infiniteRepeatable(tween(9000, easing = FastOutSlowInEasing), RepeatMode.Reverse),
        label = "drift",
    )

    Box(
        modifier = modifier
            .fillMaxSize()
            .background(Brush.verticalGradient(listOf(glass.bgTop, glass.bgBottom))),
    ) {
        Canvas(modifier = Modifier.fillMaxSize()) {
            val w = size.width
            val h = size.height
            drawCircle(
                brush = Brush.radialGradient(
                    colors = listOf(glass.accentSecondary.copy(alpha = if (glass.isDark) 0.30f else 0.16f), Color.Transparent),
                    center = Offset(w * (0.15f + 0.12f * drift), h * 0.12f),
                    radius = w * 0.85f,
                ),
                radius = w * 0.85f,
                center = Offset(w * (0.15f + 0.12f * drift), h * 0.12f),
            )
            drawCircle(
                brush = Brush.radialGradient(
                    colors = listOf(glass.accentTertiary.copy(alpha = if (glass.isDark) 0.28f else 0.14f), Color.Transparent),
                    center = Offset(w * (0.88f - 0.1f * drift), h * 0.42f),
                    radius = w * 0.78f,
                ),
                radius = w * 0.78f,
                center = Offset(w * (0.88f - 0.1f * drift), h * 0.42f),
            )
            drawCircle(
                brush = Brush.radialGradient(
                    colors = listOf(glass.accentPrimary.copy(alpha = if (glass.isDark) 0.18f else 0.12f), Color.Transparent),
                    center = Offset(w * 0.5f, h * 0.92f),
                    radius = w * 0.7f,
                ),
                radius = w * 0.7f,
                center = Offset(w * 0.5f, h * 0.92f),
            )
        }
        content()
    }
}

@Composable
fun GlassCard(
    modifier: Modifier = Modifier,
    rgbBorder: Boolean = false,
    cornerRadius: Dp = 22.dp,
    padding: PaddingValues = PaddingValues(16.dp),
    onClick: (() -> Unit)? = null,
    content: @Composable ColumnScope.() -> Unit,
) {
    val glass = LocalLuxoraGlass.current
    val shape = RoundedCornerShape(cornerRadius)
    val borderBrush = if (rgbBorder) {
        val inf = rememberInfiniteTransition(label = "rgb")
        val shift by inf.animateFloat(
            initialValue = 0f,
            targetValue = 800f,
            animationSpec = infiniteRepeatable(tween(4200, easing = LinearEasing), RepeatMode.Reverse),
            label = "shift",
        )
        Brush.linearGradient(
            colors = listOf(glass.accentPrimary, glass.accentSecondary, glass.accentTertiary, glass.accentPrimary),
            start = Offset(shift * 0.4f, 0f),
            end = Offset(shift + 400f, 500f),
        )
    } else {
        Brush.linearGradient(listOf(glass.glassBorder, glass.glassBorder.copy(alpha = 0.2f)))
    }

    val clickableMod = if (onClick != null) Modifier.clickable { onClick() } else Modifier

    Column(
        modifier = modifier
            .clip(shape)
            .background(
                Brush.verticalGradient(
                    listOf(
                        glass.glassSurfaceStrong.copy(alpha = if (glass.isDark) 0.72f else 0.9f),
                        glass.glassSurface.copy(alpha = if (glass.isDark) 0.56f else 0.78f),
                    ),
                ),
            )
            .border(width = if (rgbBorder) 1.5.dp else 1.dp, brush = borderBrush, shape = shape)
            .then(clickableMod)
            .padding(padding),
        content = content,
    )
}

@Composable
fun ShinyGlassButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    loading: Boolean = false,
    icon: ImageVector? = null,
    colors: List<Color>? = null,
) {
    val glass = LocalLuxoraGlass.current
    val interaction = remember { MutableInteractionSource() }
    val pressed by interaction.collectIsPressedAsState()
    val scale by animateFloatAsState(if (pressed && enabled) 0.96f else 1f, tween(110), label = "btnScale")
    val gradColors = colors ?: listOf(glass.accentSecondary, glass.accentTertiary)

    Box(
        modifier = modifier
            .scale(scale)
            .height(52.dp)
            .clip(RoundedCornerShape(16.dp))
            .background(
                Brush.horizontalGradient(
                    if (enabled) gradColors else listOf(Color.Gray.copy(alpha = 0.45f), Color.Gray.copy(alpha = 0.35f)),
                ),
            )
            .border(
                1.dp,
                Brush.verticalGradient(listOf(Color.White.copy(alpha = 0.55f), Color.White.copy(alpha = 0.08f))),
                RoundedCornerShape(16.dp),
            )
            .clickable(enabled = enabled && !loading, interactionSource = interaction, indication = null) { onClick() },
        contentAlignment = Alignment.Center,
    ) {
        // Subtle reflective glass highlight strip on top half
        Box(
            modifier = Modifier
                .align(Alignment.TopCenter)
                .fillMaxWidth()
                .height(22.dp)
                .background(Brush.verticalGradient(listOf(Color.White.copy(alpha = 0.24f), Color.Transparent))),
        )
        if (loading) {
            CircularProgressIndicator(modifier = Modifier.size(22.dp), color = Color.White, strokeWidth = 2.5.dp)
        } else {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.Center) {
                if (icon != null) {
                    Icon(icon, contentDescription = null, tint = Color.White, modifier = Modifier.size(18.dp))
                    Spacer(Modifier.width(8.dp))
                }
                Text(text, style = MaterialTheme.typography.labelLarge, color = Color.White, fontWeight = FontWeight.SemiBold)
            }
        }
    }
}

@Composable
fun GlassOutlinedButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    icon: ImageVector? = null,
    enabled: Boolean = true,
) {
    val glass = LocalLuxoraGlass.current
    Box(
        modifier = modifier
            .height(48.dp)
            .clip(RoundedCornerShape(14.dp))
            .background(glass.glassSurface)
            .border(1.dp, glass.accentPrimary.copy(alpha = 0.55f), RoundedCornerShape(14.dp))
            .clickable(enabled = enabled) { onClick() }
            .padding(horizontal = 16.dp),
        contentAlignment = Alignment.Center,
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            if (icon != null) {
                Icon(icon, contentDescription = null, tint = glass.accentPrimary, modifier = Modifier.size(18.dp))
                Spacer(Modifier.width(8.dp))
            }
            Text(text, style = MaterialTheme.typography.labelLarge, color = glass.textPrimary)
        }
    }
}

@Composable
fun GlassTextField(
    value: String,
    onValueChange: (String) -> Unit,
    label: String,
    modifier: Modifier = Modifier,
    leadingIcon: ImageVector? = null,
    keyboardType: KeyboardType = KeyboardType.Text,
    singleLine: Boolean = true,
    enabled: Boolean = true,
    supportingText: String? = null,
) {
    val glass = LocalLuxoraGlass.current
    OutlinedTextField(
        value = value,
        onValueChange = onValueChange,
        label = { Text(label) },
        leadingIcon = leadingIcon?.let { { Icon(it, contentDescription = null, tint = glass.accentPrimary) } },
        singleLine = singleLine,
        enabled = enabled,
        keyboardOptions = KeyboardOptions(keyboardType = keyboardType),
        supportingText = supportingText?.let { { Text(it, color = glass.textSecondary) } },
        shape = RoundedCornerShape(16.dp),
        colors = OutlinedTextFieldDefaults.colors(
            focusedTextColor = glass.textPrimary,
            unfocusedTextColor = glass.textPrimary,
            focusedContainerColor = if (glass.isDark) Color(0x400E1733) else Color(0xCCFFFFFF),
            unfocusedContainerColor = if (glass.isDark) Color(0x300E1733) else Color(0x99FFFFFF),
            focusedBorderColor = glass.accentPrimary,
            unfocusedBorderColor = glass.glassBorder,
            focusedLabelColor = glass.accentPrimary,
            unfocusedLabelColor = glass.textSecondary,
            cursorColor = glass.accentPrimary,
        ),
        modifier = modifier.fillMaxWidth(),
    )
}

/**
 * Water-glass password field with Eye / Eye-Off visibility toggle.
 * Password is hidden by default and toggling visibility NEVER clears the value.
 */
@Composable
fun GlassPasswordField(
    value: String,
    onValueChange: (String) -> Unit,
    label: String,
    modifier: Modifier = Modifier,
    leadingIcon: ImageVector? = null,
) {
    val glass = LocalLuxoraGlass.current
    var visible by remember { mutableStateOf(false) }

    OutlinedTextField(
        value = value,
        onValueChange = onValueChange,
        label = { Text(label) },
        leadingIcon = leadingIcon?.let { { Icon(it, contentDescription = null, tint = glass.accentPrimary) } },
        trailingIcon = {
            IconButton(onClick = { visible = !visible }) {
                Icon(
                    imageVector = if (visible) Icons.Rounded.VisibilityOff else Icons.Rounded.Visibility,
                    contentDescription = if (visible) "Hide password" else "Show password",
                    tint = glass.accentPrimary,
                )
            }
        },
        visualTransformation = if (visible) VisualTransformation.None else PasswordVisualTransformation(),
        singleLine = true,
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
        shape = RoundedCornerShape(16.dp),
        colors = OutlinedTextFieldDefaults.colors(
            focusedTextColor = glass.textPrimary,
            unfocusedTextColor = glass.textPrimary,
            focusedContainerColor = if (glass.isDark) Color(0x400E1733) else Color(0xCCFFFFFF),
            unfocusedContainerColor = if (glass.isDark) Color(0x300E1733) else Color(0x99FFFFFF),
            focusedBorderColor = glass.accentPrimary,
            unfocusedBorderColor = glass.glassBorder,
            focusedLabelColor = glass.accentPrimary,
            unfocusedLabelColor = glass.textSecondary,
            cursorColor = glass.accentPrimary,
        ),
        modifier = modifier.fillMaxWidth(),
    )
}

@Composable
fun AnimatedInrBalance(
    paise: Long,
    modifier: Modifier = Modifier,
    fontSizeSp: Int = 32,
    color: Color? = null,
) {
    val glass = LocalLuxoraGlass.current
    val safeInt = paise.coerceIn(-2_000_000_000L, 2_000_000_000L).toInt()
    val animated by animateIntAsState(
        targetValue = safeInt,
        animationSpec = tween(durationMillis = 650, easing = FastOutSlowInEasing),
        label = "balanceCounter",
    )
    Text(
        text = formatInrFromPaise(animated.toLong()),
        modifier = modifier,
        style = MaterialTheme.typography.displayLarge.copy(fontSize = fontSizeSp.sp, fontWeight = FontWeight.Bold),
        color = color ?: glass.textPrimary,
        maxLines = 1,
    )
}

@Composable
fun StatusBadge(status: String, modifier: Modifier = Modifier) {
    val color = when (status.uppercase()) {
        "APPROVED", "COMPLETED", "ACTIVE", "VERIFIED", "CLAIMED", "RESOLVED" -> LuxoraEmerald
        "PENDING", "AWAITING_REVIEW", "PROCESSING", "ELIGIBLE", "OPEN", "IN_PROGRESS" -> LuxoraAmber
        "REJECTED", "FAILED", "BLOCKED", "SUSPENDED", "INELIGIBLE", "CLOSED" -> LuxoraRose
        else -> LuxoraCyan
    }
    Surface(
        modifier = modifier,
        color = color.copy(alpha = 0.18f),
        shape = RoundedCornerShape(99.dp),
        border = androidx.compose.foundation.BorderStroke(1.dp, color.copy(alpha = 0.55f)),
    ) {
        Text(
            text = status.replace("_", " "),
            color = color,
            style = MaterialTheme.typography.labelSmall,
            fontWeight = FontWeight.SemiBold,
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp),
        )
    }
}

@Composable
fun LuxoraBrandMark(
    modifier: Modifier = Modifier,
    size: Dp = 76.dp,
    primary: Color = LuxoraCyan,
    secondary: Color = LuxoraPurple,
) {
    val inf = rememberInfiniteTransition(label = "brandPulse")
    val pulse by inf.animateFloat(
        initialValue = 0.96f,
        targetValue = 1.04f,
        animationSpec = infiniteRepeatable(tween(2400, easing = FastOutSlowInEasing), RepeatMode.Reverse),
        label = "pulse",
    )
    Box(
        modifier = modifier
            .size(size)
            .scale(pulse)
            .clip(RoundedCornerShape(size * 0.28f))
            .background(Brush.linearGradient(listOf(primary.copy(alpha = 0.28f), secondary.copy(alpha = 0.35f))))
            .border(1.8.dp, Brush.linearGradient(listOf(primary, Color.White.copy(alpha = 0.8f), secondary)), RoundedCornerShape(size * 0.28f)),
        contentAlignment = Alignment.Center,
    ) {
        Canvas(modifier = Modifier.size(size * 0.6f)) {
            val w = this.size.width
            val h = this.size.height
            val diamond = Path().apply {
                moveTo(w * 0.5f, h * 0.04f)
                lineTo(w * 0.94f, h * 0.5f)
                lineTo(w * 0.5f, h * 0.96f)
                lineTo(w * 0.06f, h * 0.5f)
                close()
            }
            drawPath(
                diamond,
                brush = Brush.linearGradient(listOf(primary, secondary)),
                style = Stroke(width = w * 0.1f, cap = StrokeCap.Round),
            )
            // Stylized L mark inside diamond
            val lPath = Path().apply {
                moveTo(w * 0.38f, h * 0.30f)
                lineTo(w * 0.38f, h * 0.66f)
                lineTo(w * 0.66f, h * 0.66f)
            }
            drawPath(lPath, color = Color.White, style = Stroke(width = w * 0.11f, cap = StrokeCap.Round))
        }
    }
}

@Composable
fun LuxoraSplashScreen(
    appTitle: String,
    subtitle: String,
    onFinished: () -> Unit,
) {
    var visible by remember { mutableStateOf(false) }
    val alpha by animateFloatAsState(if (visible) 1f else 0f, tween(700), label = "splashAlpha")
    val scale by animateFloatAsState(if (visible) 1f else 0.78f, tween(750, easing = FastOutSlowInEasing), label = "splashScale")

    LaunchedEffect(Unit) {
        visible = true
        delay(1350)
        onFinished()
    }

    val glass = LocalLuxoraGlass.current
    WaterGlassBackground {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .alpha(alpha)
                .scale(scale),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.Center,
        ) {
            LuxoraBrandMark(size = 96.dp, primary = glass.accentPrimary, secondary = glass.accentTertiary)
            Spacer(Modifier.height(22.dp))
            Text(
                appTitle,
                style = MaterialTheme.typography.headlineLarge,
                color = glass.textPrimary,
                letterSpacing = 2.sp,
            )
            Spacer(Modifier.height(8.dp))
            Text(
                subtitle,
                style = MaterialTheme.typography.bodyMedium,
                color = glass.accentPrimary,
                textAlign = TextAlign.Center,
            )
            Spacer(Modifier.height(34.dp))
            CircularProgressIndicator(
                modifier = Modifier.size(26.dp),
                color = glass.accentPrimary,
                strokeWidth = 2.5.dp,
            )
        }
    }
}

@Composable
fun SandboxBanner(text: String) {
    Surface(
        color = LuxoraAmber.copy(alpha = 0.15f),
        shape = RoundedCornerShape(12.dp),
        border = androidx.compose.foundation.BorderStroke(1.dp, LuxoraAmber.copy(alpha = 0.45f)),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Text(
            text = text,
            color = LuxoraAmber,
            style = MaterialTheme.typography.labelSmall,
            fontWeight = FontWeight.SemiBold,
            textAlign = TextAlign.Center,
            modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp),
        )
    }
}

@Composable
fun QrCodeImage(payload: String, modifier: Modifier = Modifier, sizePx: Int = 420) {
    val bitmap = remember(payload) {
        try {
            val matrix = QRCodeWriter().encode(payload, BarcodeFormat.QR_CODE, sizePx, sizePx)
            val bmp = Bitmap.createBitmap(sizePx, sizePx, Bitmap.Config.ARGB_8888)
            for (x in 0 until sizePx) {
                for (y in 0 until sizePx) {
                    bmp.setPixel(x, y, if (matrix[x, y]) AndroidColor.BLACK else AndroidColor.WHITE)
                }
            }
            bmp
        } catch (_: Exception) {
            null
        }
    }
    if (bitmap != null) {
        Box(
            modifier = modifier
                .clip(RoundedCornerShape(16.dp))
                .background(Color.White)
                .padding(10.dp),
            contentAlignment = Alignment.Center,
        ) {
            Image(
                bitmap = bitmap.asImageBitmap(),
                contentDescription = "UPI QR Code",
                modifier = Modifier.size(180.dp),
            )
        }
    }
}

@Composable
fun MetricTile(
    title: String,
    value: String,
    modifier: Modifier = Modifier,
    accent: Color? = null,
) {
    val glass = LocalLuxoraGlass.current
    GlassCard(modifier = modifier, padding = PaddingValues(14.dp), cornerRadius = 18.dp) {
        Text(title, style = MaterialTheme.typography.labelSmall, color = glass.textSecondary, maxLines = 2)
        Spacer(Modifier.height(6.dp))
        Text(
            value,
            style = MaterialTheme.typography.titleLarge,
            color = accent ?: glass.textPrimary,
            fontWeight = FontWeight.Bold,
            maxLines = 1,
        )
    }
}

@Composable
fun ConfirmActionDialog(
    title: String,
    message: String,
    confirmText: String,
    cancelText: String,
    onConfirm: () -> Unit,
    onDismiss: () -> Unit,
) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(title, fontFamily = PoppinsFamily, fontWeight = FontWeight.SemiBold) },
        text = { Text(message, style = MaterialTheme.typography.bodyMedium) },
        confirmButton = {
            TextButton(onClick = onConfirm) {
                Text(confirmText, color = LuxoraCyan, fontWeight = FontWeight.Bold)
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text(cancelText) }
        },
    )
}
