import "./globals.css";
export const metadata = {
  title: "Rota | On-call planning",
  description: "A clear plan for every on-call hour.",
};
export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
