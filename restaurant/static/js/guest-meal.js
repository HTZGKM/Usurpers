function makeMealLine(dish, id, quantity, note = "") {
  return { id, key: dish.key, dishId: dish.id, name: dish.name, quantity, note, unitPrice: dish.price };
}

function mealLineUnavailable(line, menu) {
  const dish = menu.get(line.key);
  return !dish || dish.sold || (line.dishId != null && dish.id !== line.dishId);
}

function restoreMealBag(savedBag, menu) {
  const lines = Array.isArray(savedBag)
    ? savedBag
    : Object.entries(savedBag ?? {}).map(([key, quantity]) => ({ key, quantity }));
  return lines.flatMap((line, index) => {
    const dish = line?.dishId == null ? menu.get(line?.key) : [...menu.values()].find(item => item.id === line.dishId);
    if (!Number.isInteger(line?.quantity) || line.quantity < 1) return [];
    if (!dish) {
      if (!Number.isInteger(line.dishId) || typeof line.name !== "string" || !Number.isFinite(line.unitPrice)) return [];
      return [{ id: line.id ?? index + 1, dishId: line.dishId, key: "unavailable-" + line.dishId,
        name: line.name, unitPrice: line.unitPrice, quantity: Math.min(99, line.quantity),
        note: typeof line.note === "string" ? line.note : "" }];
    }
    return [makeMealLine(
      dish,
      line.id ?? index + 1,
      Math.min(99, line.quantity),
      typeof line.note === "string" ? line.note : "",
    )];
  });
}

function mealTotal(lines) {
  return lines.reduce((sum, line) => sum + Math.round(line.unitPrice * 100) * line.quantity, 0) / 100;
}
