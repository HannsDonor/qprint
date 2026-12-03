export function expirySecondsLeft(expiresAt: string) {
  return Math.max(0, Math.ceil((new Date(expiresAt).getTime() - Date.now()) / 1000));
}

export function formatExpiryCountdown(seconds: number) {
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor(seconds / 3600) % 24;
  const minutes = Math.floor(seconds / 60) % 60;
  const remainingSeconds = seconds % 60;
  const formattedMinutes = String(minutes).padStart(2, "0");
  if (days > 0) return `${days}d ${hours}h`;
  return hours ? `${hours}h ${formattedMinutes}m` : `${formattedMinutes}:${String(remainingSeconds).padStart(2, "0")}`;
}
