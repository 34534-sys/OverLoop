//! Image decoding, quality checks, and privacy-safe re-encoding.

use image::{imageops::FilterType, DynamicImage, GrayImage, ImageFormat};
use std::io::Cursor;

pub const MAX_BYTES: usize = 10 * 1024 * 1024;
const MAX_EDGE: u32 = 1024;
const MIN_EDGE: u32 = 160;
/// Decoding limits: a tiny file can declare a gigantic canvas ("image bomb").
const MAX_DECODE_EDGE: u32 = 8000;
const MAX_DECODE_ALLOC: u64 = 128 * 1024 * 1024;
const MIN_BRIGHTNESS: f64 = 28.0; // mean luma 0-255
const MAX_BRIGHTNESS: f64 = 240.0; // washed out: flash glare or pointing at a window
const MIN_SHARPNESS: f64 = 12.0; // Laplacian variance on a 512px greyscale copy

#[derive(Debug, PartialEq)]
pub enum Rejection {
    TooLarge,
    TooManyPixels,
    Unsupported,
    TooSmall,
    TooDark,
    TooBright,
    TooBlurry,
}

impl Rejection {
    pub fn code(&self) -> &'static str {
        match self {
            Rejection::TooLarge => "image_too_large",
            Rejection::TooManyPixels => "image_too_many_pixels",
            Rejection::Unsupported => "unsupported_image",
            Rejection::TooSmall => "image_too_small",
            Rejection::TooDark => "image_too_dark",
            Rejection::TooBright => "image_too_bright",
            Rejection::TooBlurry => "image_too_blurry",
        }
    }
    pub fn message_th(&self) -> &'static str {
        match self {
            Rejection::TooLarge => "รูปภาพต้องไม่เกิน 10 MB",
            Rejection::TooManyPixels => "ความละเอียดรูปสูงเกินไป (ไม่เกิน 8000 พิกเซลต่อด้าน)",
            Rejection::Unsupported => "รองรับเฉพาะไฟล์ JPG, PNG หรือ WebP",
            Rejection::TooSmall => "รูปภาพเล็กเกินไป กรุณาถ่ายให้อุปกรณ์เต็มเฟรม",
            Rejection::TooDark => "รูปมืดเกินไป กรุณาถ่ายในที่มีแสงสว่าง",
            Rejection::TooBright => "รูปสว่างจ้าเกินไป ปิดแฟลชหรือหันหลังให้หน้าต่างแล้วถ่ายใหม่",
            Rejection::TooBlurry => "รูปเบลอ กรุณาถือกล้องให้นิ่งแล้วถ่ายใหม่",
        }
    }
}

pub struct Prepared {
    /// Re-encoded JPEG: resized, metadata (EXIF/GPS) dropped.
    pub jpeg: Vec<u8>,
    pub width: u32,
    pub height: u32,
    pub brightness: f64,
    pub sharpness: f64,
}

pub fn prepare(bytes: &[u8]) -> Result<Prepared, Rejection> {
    if bytes.len() > MAX_BYTES {
        return Err(Rejection::TooLarge);
    }
    let format = image::guess_format(bytes).map_err(|_| Rejection::Unsupported)?;
    if !matches!(format, ImageFormat::Jpeg | ImageFormat::Png | ImageFormat::WebP) {
        return Err(Rejection::Unsupported);
    }
    // Read only the header first and refuse huge canvases before allocating anything.
    let (w, h) = image::ImageReader::with_format(Cursor::new(bytes), format)
        .into_dimensions()
        .map_err(|_| Rejection::Unsupported)?;
    if w > MAX_DECODE_EDGE || h > MAX_DECODE_EDGE {
        return Err(Rejection::TooManyPixels);
    }
    let mut reader = image::ImageReader::with_format(Cursor::new(bytes), format);
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(MAX_DECODE_EDGE);
    limits.max_image_height = Some(MAX_DECODE_EDGE);
    limits.max_alloc = Some(MAX_DECODE_ALLOC);
    reader.limits(limits);
    let img = reader.decode().map_err(|e| match e {
        image::ImageError::Limits(_) => Rejection::TooManyPixels,
        _ => Rejection::Unsupported,
    })?;
    if img.width().min(img.height()) < MIN_EDGE {
        return Err(Rejection::TooSmall);
    }

    let gray = img.resize(512, 512, FilterType::Triangle).to_luma8();
    let brightness = mean(&gray);
    if brightness < MIN_BRIGHTNESS {
        return Err(Rejection::TooDark);
    }
    if brightness > MAX_BRIGHTNESS {
        return Err(Rejection::TooBright);
    }
    let sharpness = laplacian_variance(&gray);
    if sharpness < MIN_SHARPNESS {
        return Err(Rejection::TooBlurry);
    }

    let resized: DynamicImage = if img.width().max(img.height()) > MAX_EDGE {
        img.resize(MAX_EDGE, MAX_EDGE, FilterType::Lanczos3)
    } else {
        img
    };
    let rgb = resized.to_rgb8();
    let mut jpeg = Vec::new();
    image::codecs::jpeg::JpegEncoder::new_with_quality(Cursor::new(&mut jpeg), 85)
        .encode_image(&rgb)
        .map_err(|_| Rejection::Unsupported)?;

    Ok(Prepared { jpeg, width: rgb.width(), height: rgb.height(), brightness, sharpness })
}

fn mean(g: &GrayImage) -> f64 {
    let n = (g.width() * g.height()) as f64;
    g.pixels().map(|p| p.0[0] as f64).sum::<f64>() / n.max(1.0)
}

/// Variance of the 4-neighbour Laplacian — a standard focus measure.
pub fn laplacian_variance(g: &GrayImage) -> f64 {
    let (w, h) = g.dimensions();
    if w < 3 || h < 3 {
        return 0.0;
    }
    let px = |x: u32, y: u32| g.get_pixel(x, y).0[0] as f64;
    let mut sum = 0.0;
    let mut sum_sq = 0.0;
    let mut n = 0.0;
    for y in 1..h - 1 {
        for x in 1..w - 1 {
            let l = px(x - 1, y) + px(x + 1, y) + px(x, y - 1) + px(x, y + 1) - 4.0 * px(x, y);
            sum += l;
            sum_sq += l * l;
            n += 1.0;
        }
    }
    let m = sum / n;
    sum_sq / n - m * m
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{Rgb, RgbImage};

    fn crc32(data: &[u8]) -> u32 {
        let mut crc = 0xFFFF_FFFFu32;
        for &b in data {
            crc ^= b as u32;
            for _ in 0..8 {
                crc = if crc & 1 != 0 { (crc >> 1) ^ 0xEDB8_8320 } else { crc >> 1 };
            }
        }
        !crc
    }

    /// A few-byte PNG whose header claims a huge canvas (an "image bomb").
    fn png_header_only(w: u32, h: u32) -> Vec<u8> {
        let mut out = vec![0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A];
        let mut ihdr = b"IHDR".to_vec();
        ihdr.extend_from_slice(&w.to_be_bytes());
        ihdr.extend_from_slice(&h.to_be_bytes());
        ihdr.extend_from_slice(&[8, 2, 0, 0, 0]); // 8-bit RGB
        out.extend_from_slice(&13u32.to_be_bytes());
        out.extend_from_slice(&ihdr);
        out.extend_from_slice(&crc32(&ihdr).to_be_bytes());
        // A real bomb carries a tiny compressed IDAT; an empty zlib stream is enough here.
        let mut idat = b"IDAT".to_vec();
        idat.extend_from_slice(&[0x78, 0x9c, 0x03, 0x00, 0x00, 0x00, 0x00, 0x01]);
        out.extend_from_slice(&8u32.to_be_bytes());
        out.extend_from_slice(&idat);
        out.extend_from_slice(&crc32(&idat).to_be_bytes());
        out.extend_from_slice(&0u32.to_be_bytes());
        out.extend_from_slice(b"IEND");
        out.extend_from_slice(&crc32(b"IEND").to_be_bytes());
        out
    }

    #[test]
    fn rejects_huge_canvas_from_the_header_alone() {
        let bomb = png_header_only(12_000, 12_000);
        assert!(bomb.len() < 100);
        assert_eq!(prepare(&bomb).err(), Some(Rejection::TooManyPixels));
    }

    fn encode(img: &RgbImage) -> Vec<u8> {
        let mut out = Vec::new();
        img.write_to(&mut Cursor::new(&mut out), ImageFormat::Png).unwrap();
        out
    }

    fn checkerboard(size: u32, cell: u32) -> RgbImage {
        RgbImage::from_fn(size, size, |x, y| {
            if ((x / cell) + (y / cell)) % 2 == 0 { Rgb([230, 230, 230]) } else { Rgb([40, 40, 40]) }
        })
    }

    #[test]
    fn sharp_image_passes_and_is_resized() {
        let p = prepare(&encode(&checkerboard(1600, 20))).expect("should pass");
        assert_eq!(p.width.max(p.height), 1024);
        assert_eq!(&p.jpeg[..2], &[0xFF, 0xD8]); // JPEG magic
    }

    #[test]
    fn dark_image_rejected() {
        let img = RgbImage::from_pixel(400, 400, Rgb([5, 5, 5]));
        assert_eq!(prepare(&encode(&img)).err(), Some(Rejection::TooDark));
    }

    #[test]
    fn flat_image_rejected_as_blurry() {
        let img = RgbImage::from_pixel(400, 400, Rgb([128, 128, 128]));
        assert_eq!(prepare(&encode(&img)).err(), Some(Rejection::TooBlurry));
    }

    #[test]
    fn tiny_and_garbage_rejected() {
        assert_eq!(prepare(&encode(&checkerboard(100, 10))).err(), Some(Rejection::TooSmall));
        assert_eq!(prepare(b"not an image").err(), Some(Rejection::Unsupported));
    }

    #[test]
    fn washed_out_photo_is_rejected_with_a_thai_hint() {
        let white = RgbImage::from_fn(800, 800, |x, y| if ((x / 20) + (y / 20)) % 2 == 0 { Rgb([255, 255, 255]) } else { Rgb([235, 235, 235]) });
        let r = prepare(&encode(&white)).err();
        assert_eq!(r, Some(Rejection::TooBright));
        assert_eq!(Rejection::TooBright.code(), "image_too_bright");
        assert!(Rejection::TooBright.message_th().contains("สว่าง"));
    }
}
