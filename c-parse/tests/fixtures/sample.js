const cache = new Map();

function remember(key, value) {
  cache.set(key, value);
  return cache.size;
}

class Counter {
  constructor() {
    this.total = 0;
  }

  bump() {
    this.total += remember("bump", 1);
    return this.total;
  }
}

module.exports = { remember, Counter };
