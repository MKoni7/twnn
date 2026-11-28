import { describe, expect, it } from "vitest";
import { extractYupooTitle, parseSourceItemUrl, parseYupooAlbumUrl, splitTitlePrice, YupooBatchInput } from "./yupoo";

describe("parseYupooAlbumUrl", () => {
  it("accepts album links and canonicalizes to https with uid=1", () => {
    expect(parseYupooAlbumUrl("https://shop-1.x.yupoo.com/albums/246388734?uid=1&isSubCate=false")).toEqual({
      store: "shop-1",
      albumId: "246388734",
      url: "https://shop-1.x.yupoo.com/albums/246388734?uid=1",
    });
    expect(parseYupooAlbumUrl("  http://SHOP.x.yupoo.com/albums/12/  ")?.url).toBe("https://shop.x.yupoo.com/albums/12?uid=1");
  });

  it("rejects anything that is not a Yupoo album page", () => {
    for (const bad of [
      "https://shop.x.yupoo.com/albums",
      "https://shop.x.yupoo.com/categories/123",
      "https://photo.yupoo.com/shop/abc/big.jpg",
      "https://shop.x.yupoo.com.evil.example/albums/1",
      "https://evil.example/?u=shop.x.yupoo.com/albums/1",
      "https://user:pw@shop.x.yupoo.com/albums/1",
      "https://shop.x.yupoo.com:8443/albums/1",
      "https://a.b.x.yupoo.com/albums/1",
      "https://-shop.x.yupoo.com/albums/1",
      "ftp://shop.x.yupoo.com/albums/1",
      "not a url",
    ]) {
      expect(parseYupooAlbumUrl(bad), bad).toBeNull();
    }
  });
});

describe("extractYupooTitle", () => {
  it("reads the header title and decodes entities", () => {
    const html = `<h1><span data-name="x" class="showalbumheader__gallerytitle">￥168 Canvas &amp; leather tote</span><span>18</span></h1>`;
    expect(extractYupooTitle(html)).toBe("￥168 Canvas & leather tote");
  });

  it("falls back to the first og:title segment and strips markup", () => {
    const html = `<meta property="og:title" content="￥99 Wool scarf | 相册 | shop | Supplier Product Catalog">`;
    expect(extractYupooTitle(html)).toBe("￥99 Wool scarf");
    expect(extractYupooTitle(`<span class="showalbumheader__gallerytitle"><b>Hat</b> <script>x</script></span>`)).toBe("Hat x");
  });

  it("returns null when the page has no title", () => {
    expect(extractYupooTitle("<html><body>nothing</body></html>")).toBeNull();
  });
});

describe("splitTitlePrice", () => {
  it("pulls an explicit yuan price out of the title", () => {
    expect(splitTitlePrice("￥168 CAR")).toEqual({ name: "CAR", cny: "168" });
    expect(splitTitlePrice("Linen shirt - ¥ 89.50")).toEqual({ name: "Linen shirt", cny: "89.50" });
  });

  it("reads a price written as a number then Y (at the start) or 元", () => {
    expect(splitTitlePrice("430Y 【Batch】Low Top 40-48.5 AB1234-001")).toEqual({ name: "【Batch】Low Top 40-48.5 AB1234-001", cny: "430" });
    expect(splitTitlePrice("460Y【版】Runner 36-48.5")).toEqual({ name: "【版】Runner 36-48.5", cny: "460" });
    expect(splitTitlePrice("Hoodie 199元")).toEqual({ name: "Hoodie", cny: "199" });
    // "10Y" after the start is a child's size, not a price; "Yellow" is a word.
    expect(splitTitlePrice("Kids tee 8Y 10Y")).toEqual({ name: "Kids tee 8Y 10Y", cny: null });
    expect(splitTitlePrice("12 Yellow socks")).toEqual({ name: "12 Yellow socks", cny: null });
  });

  it("reads approximate prices written with a tilde", () => {
    expect(splitTitlePrice("￥~109 CHOOOSELF VEST 55102301 (im 185CM 70KG iwear size M in the photo)")).toEqual({
      name: "CHOOOSELF VEST 55102301 (im 185CM 70KG iwear size M in the photo)",
      cny: "109",
    });
    expect(splitTitlePrice("￥ ~ 135 LONG-SLEEVE 55070375")).toEqual({ name: "LONG-SLEEVE 55070375", cny: "135" });
    expect(splitTitlePrice("¥～89 Tote")).toEqual({ name: "Tote", cny: "89" });
  });

  it("adds up a set priced per piece, with the yuan sign after each label", () => {
    expect(splitTitlePrice("TOP￥~229 PANTS￥~236 SWEATER TROUSERS FLEECE 55102742")).toEqual({
      name: "TOP PANTS SWEATER TROUSERS FLEECE 55102742",
      cny: "465",
      parts: [
        { label: "TOP", cny: "229" },
        { label: "PANTS", cny: "236" },
      ],
    });
    expect(splitTitlePrice("TOP￥~259 PANTS￥~185JACKET TROUSERS 66100314")).toMatchObject({ name: "TOP PANTS JACKET TROUSERS 66100314", cny: "444" });
    expect(splitTitlePrice("TOP ￥199 PANTS ￥~ 219 SWEATER TROUSERS")).toMatchObject({ name: "TOP PANTS SWEATER TROUSERS", cny: "418" });
  });

  it("adds up a set priced per piece after one yuan sign", () => {
    expect(splitTitlePrice("￥~TOP 99 PANTS 99 T-SHIRT SHORTS 33120556")).toEqual({
      name: "TOP PANTS T-SHIRT SHORTS 33120556",
      cny: "198",
      parts: [
        { label: "TOP", cny: "99" },
        { label: "PANTS", cny: "99" },
      ],
    });
    expect(splitTitlePrice("¥ TOP 89.5 SHORTS 60.5 Set")).toMatchObject({ name: "TOP SHORTS Set", cny: "150" });
  });

  it("keeps a single price when only one piece is priced", () => {
    expect(splitTitlePrice("HOODIE ￥~120 55100835")).toEqual({ name: "HOODIE 55100835", cny: "120" });
    expect(splitTitlePrice("￥~109 TOP 2025")).toEqual({ name: "TOP 2025", cny: "109" });
  });

  it("leaves titles without a yuan sign alone", () => {
    expect(splitTitlePrice("P120 Hoodie 2025")).toEqual({ name: "P120 Hoodie 2025", cny: null });
  });
});

describe("YupooBatchInput", () => {
  it("limits albums and photos and only allows image extensions", () => {
    const ok = { albums: [{ url: "https://s.x.yupoo.com/albums/1", photos: ["jpg", "PNG", "webp"] }] };
    expect(YupooBatchInput.safeParse(ok).success).toBe(true);
    expect(YupooBatchInput.safeParse({ albums: [] }).success).toBe(false);
    expect(YupooBatchInput.safeParse({ albums: [{ url: "https://s.x.yupoo.com/albums/1", photos: ["gif"] }] }).success).toBe(false);
    expect(YupooBatchInput.safeParse({ albums: [{ url: "https://s.x.yupoo.com/albums/1", photos: Array(11).fill("jpg") }] }).success).toBe(false);
    expect(YupooBatchInput.safeParse({ albums: Array(50).fill(ok.albums[0]) }).success).toBe(true);
    expect(YupooBatchInput.safeParse({ albums: Array(51).fill(ok.albums[0]) }).success).toBe(false);
    expect(YupooBatchInput.safeParse({ albums: [{ ...ok.albums[0], title: "￥99 Scarf" }] }).success).toBe(true);
    expect(YupooBatchInput.safeParse({ albums: [{ ...ok.albums[0], title: "x".repeat(301) }] }).success).toBe(false);
  });
});

describe("parseSourceItemUrl", () => {
  it("canonicalizes Taobao, Tmall and Weidian product links and keeps Yupoo albums", () => {
    expect(parseSourceItemUrl("https://item.taobao.com/item.htm?spm=a1z10&id=712345678901&ns=1")).toEqual({
      platform: "taobao",
      label: "Taobao",
      key: "taobao-712345678901",
      url: "https://item.taobao.com/item.htm?id=712345678901",
      store: null,
    });
    expect(parseSourceItemUrl("https://detail.tmall.com/item.htm?id=600000000001&skuId=5")?.url).toBe("https://detail.tmall.com/item.htm?id=600000000001");
    expect(parseSourceItemUrl("https://detail.tmall.com/item.htm?id=600000000001")?.key).toBe("tmall-600000000001");
    expect(parseSourceItemUrl("https://weidian.com/item.html?itemID=2737781578&wfr=c")).toMatchObject({
      platform: "weidian",
      key: "weidian-2737781578",
      url: "https://weidian.com/item.html?itemID=2737781578",
    });
    expect(parseSourceItemUrl("https://shop1234.weidian.com/item.html?itemId=55555")?.url).toBe("https://weidian.com/item.html?itemID=55555");
    expect(parseSourceItemUrl("https://s.x.yupoo.com/albums/123")).toMatchObject({ platform: "yupoo", key: "yupoo-s-123", store: "s" });
  });

  it("rejects other hosts, paths and ids", () => {
    for (const bad of [
      "https://item.taobao.com.evil.example/item.htm?id=1",
      "https://evil.example/item.htm?id=1",
      "https://item.taobao.com/item.htm",
      "https://item.taobao.com/item.htm?id=abc",
      "https://item.taobao.com/other.htm?id=1",
      "https://shop123.taobao.com/",
      "https://weidian.com/?userid=925264982",
      "https://weidian.com/item.html?itemID=1x",
      "https://user:pw@item.taobao.com/item.htm?id=1",
      "https://item.taobao.com:8443/item.htm?id=1",
      "javascript:alert(1)",
    ]) {
      expect(parseSourceItemUrl(bad), bad).toBeNull();
    }
  });
});

describe("YupooBatchInput price and store", () => {
  const item = { url: "https://weidian.com/item.html?itemID=1", photos: ["jpg"] };
  it("accepts a yuan price and a store name", () => {
    expect(YupooBatchInput.safeParse({ albums: [{ ...item, cny: "82", store: "Shop" }] }).success).toBe(true);
    expect(YupooBatchInput.safeParse({ albums: [{ ...item, cny: "82.5" }] }).success).toBe(true);
  });
  it("rejects malformed prices and long store names", () => {
    expect(YupooBatchInput.safeParse({ albums: [{ ...item, cny: "-1" }] }).success).toBe(false);
    expect(YupooBatchInput.safeParse({ albums: [{ ...item, cny: "1.234" }] }).success).toBe(false);
    expect(YupooBatchInput.safeParse({ albums: [{ ...item, cny: "abc" }] }).success).toBe(false);
    expect(YupooBatchInput.safeParse({ albums: [{ ...item, store: "x".repeat(121) }] }).success).toBe(false);
  });
});
