// Decoration that looks like a QR code. It is not a scannable code.
export const QR_SIZE = 21;
export const QR_PATH = Array.from({ length: QR_SIZE * QR_SIZE }, (_, i) => {
  const x = i % QR_SIZE, y = Math.floor(i / QR_SIZE), far = QR_SIZE - 7;
  const corner = [[0, 0], [far, 0], [0, far]].find(([cx, cy]) => x >= cx - 1 && x <= cx + 7 && y >= cy - 1 && y <= cy + 7);
  if (corner) {
    const ring = Math.max(Math.abs(x - corner[0] - 3), Math.abs(y - corner[1] - 3));
    return ring === 3 || ring <= 1 ? `M${x} ${y}h1v1h-1z` : "";
  }
  return Math.abs(Math.sin(x * 12.9898 + y * 78.233) * 43758.5453) % 1 < 0.48 ? `M${x} ${y}h1v1h-1z` : "";
}).join("");
