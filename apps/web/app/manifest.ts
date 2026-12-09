import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Over-Loop — เรดาร์ขยะอันตราย",
    short_name: "Over-Loop",
    description: "แจ้งเหตุเผาหรือลักลอบทิ้งขยะอันตราย และดูแผนที่เรดาร์",
    start_url: "/",
    display: "standalone",
    background_color: "#f6f8f4",
    theme_color: "#1f8a4c",
    lang: "th",
    icons: [{ src: "/icon.svg", sizes: "any", type: "image/svg+xml" }],
  };
}
