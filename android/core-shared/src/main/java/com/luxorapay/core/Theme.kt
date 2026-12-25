package com.luxorapay.core

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.tween
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp

val LuxoraNavy = Color(0xFF060B18)
val LuxoraDeepNavy = Color(0xFF0B132B)
val LuxoraElectricBlue = Color(0xFF2563EB)
val LuxoraCyan = Color(0xFF00E5FF)
val LuxoraPurple = Color(0xFF8B5CF6)
val LuxoraSoftViolet = Color(0xFFA78BFA)
val LuxoraWhite = Color(0xFFF8FAFC)
val LuxoraEmerald = Color(0xFF10B981)
val LuxoraAmber = Color(0xFFF59E0B)
val LuxoraRose = Color(0xFFF43F5E)
val LuxoraGold = Color(0xFFFBBF24)

val PoppinsFamily = FontFamily(
    Font(R.font.poppins_regular, FontWeight.Normal),
    Font(R.font.poppins_medium, FontWeight.Medium),
    Font(R.font.poppins_semibold, FontWeight.SemiBold),
    Font(R.font.poppins_bold, FontWeight.Bold),
)

val InterFamily = FontFamily(
    Font(R.font.inter_regular, FontWeight.Normal),
    Font(R.font.inter_regular, FontWeight.Medium),
    Font(R.font.inter_regular, FontWeight.SemiBold),
)

val LuxoraTypography = Typography(
    displayLarge = TextStyle(fontFamily = PoppinsFamily, fontWeight = FontWeight.Bold, fontSize = 32.sp, lineHeight = 40.sp),
    headlineLarge = TextStyle(fontFamily = PoppinsFamily, fontWeight = FontWeight.Bold, fontSize = 26.sp, lineHeight = 32.sp),
    headlineMedium = TextStyle(fontFamily = PoppinsFamily, fontWeight = FontWeight.SemiBold, fontSize = 21.sp, lineHeight = 28.sp),
    titleLarge = TextStyle(fontFamily = PoppinsFamily, fontWeight = FontWeight.SemiBold, fontSize = 18.sp, lineHeight = 24.sp),
    titleMedium = TextStyle(fontFamily = PoppinsFamily, fontWeight = FontWeight.Medium, fontSize = 15.sp, lineHeight = 22.sp),
    bodyLarge = TextStyle(fontFamily = InterFamily, fontWeight = FontWeight.Normal, fontSize = 15.sp, lineHeight = 22.sp),
    bodyMedium = TextStyle(fontFamily = InterFamily, fontWeight = FontWeight.Normal, fontSize = 13.sp, lineHeight = 19.sp),
    labelLarge = TextStyle(fontFamily = PoppinsFamily, fontWeight = FontWeight.SemiBold, fontSize = 14.sp, lineHeight = 20.sp),
    labelMedium = TextStyle(fontFamily = InterFamily, fontWeight = FontWeight.Medium, fontSize = 12.sp, lineHeight = 16.sp),
    labelSmall = TextStyle(fontFamily = InterFamily, fontWeight = FontWeight.Normal, fontSize = 11.sp, lineHeight = 14.sp),
)

@Immutable
data class LuxoraGlassPalette(
    val isDark: Boolean,
    val bgTop: Color,
    val bgBottom: Color,
    val glassSurface: Color,
    val glassSurfaceStrong: Color,
    val glassBorder: Color,
    val textPrimary: Color,
    val textSecondary: Color,
    val accentPrimary: Color,
    val accentSecondary: Color,
    val accentTertiary: Color,
)

val LocalLuxoraGlass = staticCompositionLocalOf {
    LuxoraGlassPalette(
        isDark = true,
        bgTop = LuxoraNavy,
        bgBottom = LuxoraDeepNavy,
        glassSurface = Color(0x28FFFFFF),
        glassSurfaceStrong = Color(0x3D14203F),
        glassBorder = Color(0x45FFFFFF),
        textPrimary = LuxoraWhite,
        textSecondary = Color(0xFFB4C6E7),
        accentPrimary = LuxoraCyan,
        accentSecondary = LuxoraElectricBlue,
        accentTertiary = LuxoraPurple,
    )
}

@Composable
fun LuxoraPayTheme(
    darkTheme: Boolean = true,
    accentPrimary: Color = LuxoraCyan,
    accentSecondary: Color = LuxoraElectricBlue,
    accentTertiary: Color = LuxoraPurple,
    content: @Composable () -> Unit,
) {
    val bgTop = animateColorAsState(if (darkTheme) LuxoraNavy else Color(0xFFEFF4FF), tween(350), label = "bgTop")
    val bgBottom = animateColorAsState(if (darkTheme) Color(0xFF0E1733) else Color(0xFFF6F2FF), tween(350), label = "bgBottom")
    val surface = animateColorAsState(if (darkTheme) Color(0x22162247) else Color(0xBBFFFFFF), tween(350), label = "surf")
    val surfaceStrong = animateColorAsState(if (darkTheme) Color(0xCC111A36) else Color(0xE6FFFFFF), tween(350), label = "surfS")
    val border = animateColorAsState(if (darkTheme) Color(0x3894C5FF) else Color(0x442563EB), tween(350), label = "border")
    val textP = animateColorAsState(if (darkTheme) LuxoraWhite else Color(0xFF0F172A), tween(350), label = "textP")
    val textS = animateColorAsState(if (darkTheme) Color(0xFF9DB4D9) else Color(0xFF475569), tween(350), label = "textS")

    val glass = LuxoraGlassPalette(
        isDark = darkTheme,
        bgTop = bgTop.value,
        bgBottom = bgBottom.value,
        glassSurface = surface.value,
        glassSurfaceStrong = surfaceStrong.value,
        glassBorder = border.value,
        textPrimary = textP.value,
        textSecondary = textS.value,
        accentPrimary = accentPrimary,
        accentSecondary = accentSecondary,
        accentTertiary = accentTertiary,
    )

    val m3Colors = if (darkTheme) {
        darkColorScheme(
            primary = accentPrimary,
            secondary = accentSecondary,
            tertiary = accentTertiary,
            background = bgTop.value,
            surface = surfaceStrong.value,
            onPrimary = LuxoraNavy,
            onBackground = textP.value,
            onSurface = textP.value,
            error = LuxoraRose,
        )
    } else {
        lightColorScheme(
            primary = accentSecondary,
            secondary = accentTertiary,
            tertiary = accentPrimary,
            background = bgTop.value,
            surface = surfaceStrong.value,
            onPrimary = Color.White,
            onBackground = textP.value,
            onSurface = textP.value,
            error = LuxoraRose,
        )
    }

    CompositionLocalProvider(LocalLuxoraGlass provides glass) {
        MaterialTheme(
            colorScheme = m3Colors,
            typography = LuxoraTypography,
            content = content,
        )
    }
}
