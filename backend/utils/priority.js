function calculatePriority(donation, now = new Date()) {
  if (!donation || typeof donation !== "object" || donation.expiresAt == null) {
    return 0;
  }

  const nowMs = new Date(now).getTime();
  const expiresMs = new Date(donation.expiresAt).getTime();
  if (!Number.isFinite(nowMs) || !Number.isFinite(expiresMs)) {
    return 0;
  }

  let quantity = 0;
  if (donation.quantity != null) {
    const parsedQuantity = Number(donation.quantity);
    if (!Number.isFinite(parsedQuantity)) {
      return 0;
    }
    quantity = Math.max(0, parsedQuantity);
  }

  const hoursRemaining = (expiresMs - nowMs) / (1000 * 60 * 60);
  const urgencyScore =
    hoursRemaining <= 0 ? 100 : 100 / (1 + hoursRemaining);
  const quantityBoost = Math.min(10, Math.log1p(quantity) * 2);

  return Number((urgencyScore + quantityBoost).toFixed(2));
}

function getPriorityLevel(score) {
  if (!Number.isFinite(score)) return "Low";
  if (score >= 25) return "High";
  if (score >= 12) return "Medium";
  return "Low";
}

function calculateMatchScore(donation, distanceKm, now = new Date()) {
  const priorityScore = calculatePriority(donation, now);
  if (typeof distanceKm !== "number" || !Number.isFinite(distanceKm) || distanceKm < 0) {
    return priorityScore;
  }
  const distanceScore = 100 / (1 + distanceKm);
  return Number((priorityScore + distanceScore).toFixed(2));
}

module.exports = {
  calculatePriority,
  getPriorityLevel,
  calculateMatchScore
};
