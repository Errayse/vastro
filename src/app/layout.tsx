import type { Metadata, Viewport } from "next";
import { Golos_Text, Yeseva_One } from "next/font/google";
import type { ReactNode } from "react";
import "./globals.css";

const display = Yeseva_One({ weight: "400", subsets: ["cyrillic", "latin"], variable: "--font-display" });
const text = Golos_Text({ weight: ["400", "500", "600", "700"], subsets: ["cyrillic", "latin"], variable: "--font-text" });

export const metadata: Metadata = {
  title: "Вастро: ночной трамвай",
  description: "Кооперативный шутер-рогалик на 1–4 игроков. Зажигай маяки на парящих островах и разбуди погасшую звезду. Прямо в браузере.",
};
export const viewport: Viewport = { themeColor: "#0b1020", width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="ru" className={`${display.variable} ${text.variable}`}>
      <head>
        <meta property="og:title" content="Вастро" />
        <meta property="og:image" content="/og.jpg" />
        <meta property="og:image:type" content="image/jpeg" />
        <meta property="og:image:width" content="1200" />
        <meta property="og:image:height" content="630" />
        <meta name="twitter:card" content="summary_large_image" />
      </head>
      <body>{children}</body>
    </html>
  );
}
