import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Over-Loop — ส่งขยะอิเล็กทรอนิกส์ รับแต้ม",
    short_name: "Over-Loop",
    description: "หาจุดรับคืนขยะอิเล็กทรอนิกส์ใกล้บ้าน ให้ AI ประเมินสภาพ และสะสมแต้ม",
    start_url: "/",
    display: "standalone",
    background_color: "#f6f8f4",
    theme_color: "#1f8a4c",
    lang: "th",
    icons: [{ src: "/icon.svg", sizes: "any", type: "image/svg+xml" }],
  };
}
