package com.barofit.posecamera

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Color
import android.graphics.Bitmap
import android.graphics.RenderEffect
import android.graphics.Shader
import android.os.Build
import android.widget.ImageView
import android.view.View
import android.view.ViewGroup
import androidx.camera.view.PreviewView

@SuppressLint("ViewConstructor")
class NativeCameraLayout(context: Context) : ViewGroup(context) {
  val previewView = PreviewView(context).apply {
    implementationMode = PreviewView.ImplementationMode.COMPATIBLE
    scaleType = PreviewView.ScaleType.FILL_CENTER
  }

  private val blurredPreview = ImageView(context).apply {
    scaleType = ImageView.ScaleType.FIT_XY
    visibility = View.GONE
    importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
  }
  private var blurRadius = 0f
  private var blurBitmap: Bitmap? = null
  private var captureAttempts = 0
  private val captureBlur = object : Runnable {
    override fun run() {
      if (blurRadius <= 0 || !isAttachedToWindow) return
      val source = previewView.bitmap
      if (source == null) {
        if (++captureAttempts < 20) postDelayed(this, 100)
        return
      }
      // This is display-only, in-memory, and never reaches the pose analyzer or disk.
      val divisor = if (Build.VERSION.SDK_INT >= 31) 4 else 24
      val bitmap = Bitmap.createScaledBitmap(source, (source.width / divisor).coerceAtLeast(1), (source.height / divisor).coerceAtLeast(1), true)
      if (bitmap !== source) source.recycle()
      blurredPreview.setImageBitmap(bitmap)
      blurBitmap = bitmap
      if (Build.VERSION.SDK_INT >= 31) {
        val radius = blurRadius * resources.displayMetrics.density
        blurredPreview.setRenderEffect(RenderEffect.createBlurEffect(radius, radius, Shader.TileMode.CLAMP))
      }
      blurredPreview.visibility = View.VISIBLE
    }
  }

  fun setPreviewBlurRadius(value: Float) {
    val radius = value.coerceIn(0f, 32f)
    if (radius == blurRadius) return
    blurRadius = radius
    removeCallbacks(captureBlur)
    blurredPreview.visibility = View.GONE
    blurredPreview.setImageDrawable(null)
    blurBitmap?.recycle()
    blurBitmap = null
    captureAttempts = 0
    if (radius > 0) post(captureBlur)
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    if (blurRadius > 0) post(captureBlur)
  }

  override fun onDetachedFromWindow() {
    setPreviewBlurRadius(0f)
    super.onDetachedFromWindow()
  }

  init {
    setBackgroundColor(Color.BLACK)
    addView(previewView, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
    addView(blurredPreview, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
  }

  override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
    val w = MeasureSpec.getSize(widthMeasureSpec)
    val h = MeasureSpec.getSize(heightMeasureSpec)
    setMeasuredDimension(w, h)
    val cw = MeasureSpec.makeMeasureSpec(w, MeasureSpec.EXACTLY)
    val ch = MeasureSpec.makeMeasureSpec(h, MeasureSpec.EXACTLY)
    for (i in 0 until childCount) {
      getChildAt(i).measure(cw, ch)
    }
  }

  override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
    val w = r - l
    val h = b - t
    for (i in 0 until childCount) {
      getChildAt(i).layout(0, 0, w, h)
    }
  }

  override fun requestLayout() {
    super.requestLayout()
    post(measureAndLayout)
  }

  private val measureAndLayout = Runnable {
    if (!isAttachedToWindow) return@Runnable
    measure(
      MeasureSpec.makeMeasureSpec(width, MeasureSpec.EXACTLY),
      MeasureSpec.makeMeasureSpec(height, MeasureSpec.EXACTLY)
    )
    layout(left, top, right, bottom)
  }
}
