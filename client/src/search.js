export function normalizeSearchText(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function editDistance(left, right, limit) {
  if (Math.abs(left.length - right.length) > limit) return limit + 1;
  let previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  let previousPrevious = null;
  for (let row = 1; row <= left.length; row += 1) {
    const current = [row];
    let minimum = row;
    for (let column = 1; column <= right.length; column += 1) {
      const cost = left[row - 1] === right[column - 1] ? 0 : 1;
      let distance = Math.min(
        current[column - 1] + 1,
        previous[column] + 1,
        previous[column - 1] + cost,
      );
      if (row > 1 && column > 1 && previousPrevious && left[row - 1] === right[column - 2] && left[row - 2] === right[column - 1]) {
        distance = Math.min(distance, previousPrevious[column - 2] + 1);
      }
      current[column] = distance;
      minimum = Math.min(minimum, distance);
    }
    if (minimum > limit) return limit + 1;
    previousPrevious = previous;
    previous = current;
  }
  return previous[right.length];
}

function tokenDistance(queryToken, textToken) {
  if (textToken === queryToken) return 0;
  if (textToken.startsWith(queryToken) || queryToken.startsWith(textToken)) return 0.15;
  const threshold = queryToken.length < 4 ? 0 : queryToken.length < 8 ? 1 : 2;
  const distance = editDistance(queryToken, textToken, threshold);
  return distance <= threshold ? distance + 0.35 : Infinity;
}

export function smartSearchScore(text, query) {
  const normalizedQuery = normalizeSearchText(query);
  if (!normalizedQuery) return 0;
  const normalizedText = normalizeSearchText(text);
  if (!normalizedText) return Infinity;
  const compactQuery = normalizedQuery.replace(/\s/g, '');
  const compactText = normalizedText.replace(/\s/g, '');
  if (normalizedText.includes(normalizedQuery) || compactText.includes(compactQuery)) return 0;

  const queryTokens = normalizedQuery.split(' ');
  const textTokens = normalizedText.split(' ');
  let score = 0;
  for (const queryToken of queryTokens) {
    let best = Infinity;
    for (const textToken of textTokens) best = Math.min(best, tokenDistance(queryToken, textToken));
    if (!Number.isFinite(best)) return Infinity;
    score += best;
  }
  return score;
}

export function rankSmartMatches(items, query, getText) {
  if (!query.trim()) return items;
  return items
    .map((item, index) => ({ item, index, score: smartSearchScore(getText(item), query) }))
    .filter((result) => Number.isFinite(result.score))
    .sort((left, right) => left.score - right.score || left.index - right.index)
    .map((result) => result.item);
}
