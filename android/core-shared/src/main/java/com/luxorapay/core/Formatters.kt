package com.luxorapay.core

import java.text.NumberFormat
import java.util.Locale

private val indianLocale = Locale("en", "IN")

fun formatInrFromPaise(paise: Long): String {
    val nf = NumberFormat.getCurrencyInstance(indianLocale)
    nf.minimumFractionDigits = 2
    nf.maximumFractionDigits = 2
    return nf.format(paise.toDouble() / 100.0).replace("Rs.", "₹").replace("INR", "₹").trim()
}

fun parseInrToPaise(input: String): Long? {
    val cleaned = input.replace(",", "").replace("₹", "").trim()
    if (cleaned.isEmpty()) return null
    val parsed = cleaned.toDoubleOrNull() ?: return null
    if (parsed <= 0.0) return null
    return Math.round(parsed * 100.0)
}

fun shortDate(iso: String?): String {
    if (iso.isNullOrBlank()) return "-"
    return if (iso.length >= 16) iso.substring(0, 16).replace("T", " ") else iso
}
