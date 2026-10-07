from __future__ import annotations

import asyncio
import re
from typing import Any
from urllib.parse import urlsplit

from playwright.async_api import Locator, Page

from .base import PlatformAdapter
from ..browser import BrowserSession
from ..models import PlatformHealth

ALIASES = {
    "BTC/USD": ["BTC/USD", "Bitcoin", "BTC"],
    "ETH/USD": ["ETH/USD", "Ethereum", "ETH"],
    "EUR/USD": ["EUR/USD"],
    "GBP/USD": ["GBP/USD"],
    "USD/JPY": ["USD/JPY"],
    "EUR/JPY": ["EUR/JPY"],
    "XAU/USD": ["XAU/USD", "Gold", "Ouro"],
    "XAG/USD": ["XAG/USD", "Silver", "Prata"],
}

class HezilexAdapter(PlatformAdapter):
    def __init__(self, browser: BrowserSession):
        self.browser = browser
        self.selectors: dict[str, str] = {}

    def set_selectors(self, selectors: dict[str, str] | None) -> None:
        self.selectors = {str(k): str(v) for k, v in (selectors or {}).items() if v}

    def _cloud(self, page: Page, key: str) -> Locator | None:
        selector = self.selectors.get(key)
        if not selector:
            return None
        try:
            return page.locator(selector)
        except Exception:
            return None

    async def _page(self) -> Page:
        return await self.browser.page()

    @staticmethod
    async def _text(locator: Locator) -> str:
        try:
            if await locator.count() == 0:
                return ""
            return " ".join((await locator.first.inner_text()).split())
        except Exception:
            return ""

    @staticmethod
    async def _visible(locator: Locator) -> bool:
        try:
            return await locator.count() > 0 and await locator.first.is_visible()
        except Exception:
            return False

    async def _buy(self, page: Page) -> Locator:
        cloud = self._cloud(page, "buyButton")
        if cloud is not None and await self._visible(cloud):
            return cloud
        loc = page.locator("#tour_transaction_up")
        if await self._visible(loc):
            return loc
        return page.get_by_role("button", name=re.compile(r"comprar|buy", re.I))

    async def _sell(self, page: Page) -> Locator:
        cloud = self._cloud(page, "sellButton")
        if cloud is not None and await self._visible(cloud):
            return cloud
        loc = page.locator("#tour_transaction_down")
        if await self._visible(loc):
            return loc
        return page.get_by_role("button", name=re.compile(r"vender|sell", re.I))

    async def _asset_button(self, page: Page) -> Locator:
        cloud = self._cloud(page, "assetButton")
        if cloud is not None and await self._visible(cloud):
            return cloud
        loc = page.locator("#tour_add_symbol")
        if await self._visible(loc):
            return loc
        return page.locator(".icon-button.p-0 button")

    async def _asset_search(self, page: Page) -> Locator:
        cloud = self._cloud(page, "assetSearch")
        if cloud is not None and await self._visible(cloud):
            return cloud.first
        candidates = [
            page.locator('input[placeholder*="Pesquisar"]'),
            page.locator('input[placeholder*="ativo"]'),
            page.locator(".top-megamenu input.form-control"),
            page.locator(".megamenu-symbols input"),
        ]
        for loc in candidates:
            if await self._visible(loc):
                return loc.first
        return page.locator("input[data-moedaverde-never='1']")

    async def _current_asset(self, page: Page) -> str | None:
        # Prefer the semantic selector used by the proven browser calibration.
        # This tracks the active chart tab instead of a previously calibrated static tab.
        for loc in [
            page.locator("section.theme-default > section:nth-of-type(1) .item.active .title"),
            page.locator(".item.active .title"),
            page.locator(".item.active [class*='title']"),
        ]:
            value = await self._text(loc)
            if value:
                return value

        # Cloud selector is only a fallback because a positional selector can become stale
        # after the user changes the active chart.
        cloud = self._cloud(page, "assetDisplay")
        if cloud is not None:
            value = await self._text(cloud)
            if value:
                return value
        return None

    @staticmethod
    def _parse_price(raw: str) -> float | None:
        text = str(raw or "").strip().replace(",", ".")
        match = re.search(r"(?<!\d)(\d{1,8}(?:\.\d{1,8})?)(?!\d)", text)
        if not match:
            return None
        try:
            value = float(match.group(1))
        except ValueError:
            return None
        return value if value > 0 else None

    async def _current_price(self, page: Page, current_symbol: str | None) -> tuple[float | None, str]:
        # Best source for the currently displayed chart: the visible OHLC header.
        # Hezilex renders values such as "Abr ... Máx ... Mín ... Fch 178.06900".
        try:
            body_text = await page.locator("body").inner_text(timeout=2500)
            match = re.search(
                r"(?:Fch|Fech|Close)\s*[: ]?\s*(\d{1,8}(?:[.,]\d{1,8})?)",
                body_text,
                re.I,
            )
            if match:
                value = self._parse_price(match.group(1))
                if value is not None:
                    return value, "chart_ohlc_close"
        except Exception:
            pass

        aliases = []
        raw_symbol = str(current_symbol or "").strip()
        if raw_symbol:
            aliases.append(raw_symbol)
        compact_symbol = re.sub(r"[^A-Z0-9]", "", raw_symbol.upper())
        for canonical, known in ALIASES.items():
            candidates = [canonical, *known]
            if any(
                compact_symbol and compact_symbol == re.sub(r"[^A-Z0-9]", "", str(x).upper())
                for x in candidates
            ):
                aliases.extend(candidates)

        seen_aliases = []
        for alias in aliases:
            alias = str(alias or "").strip()
            if alias and alias.lower() not in [x.lower() for x in seen_aliases]:
                seen_aliases.append(alias)

        # Fallback: visible watchlist row for the same asset. Only accept compact rows
        # where the symbol and price appear together; never climb into large containers.
        for alias in seen_aliases:
            try:
                loc = page.get_by_text(re.compile(r"^\s*"+re.escape(alias)+r"\s*$", re.I))
                count = min(await loc.count(), 20)
                for i in range(count):
                    item = loc.nth(i)
                    if not await item.is_visible():
                        continue
                    parent = item.locator("xpath=..")
                    for _ in range(2):
                        text_value = await self._text(parent)
                        if text_value and len(text_value) <= 90:
                            tokens = re.findall(r"(?<!\d)(\d{1,8}(?:[.,]\d{1,8})?)(?!\d)", text_value)
                            for token in tokens:
                                if re.search(rf"{re.escape(token)}\s*%", text_value):
                                    continue
                                value = self._parse_price(token)
                                if value is not None and value not in {1.0, 5.0}:
                                    return value, "watchlist_row"
                        parent = parent.locator("xpath=..")
            except Exception:
                continue

        return None, "unavailable"

    async def watchlist_prices(self, symbols: list[str]) -> dict[str, float]:
        """Read multiple market prices from the visible Hezilex symbol list without changing tabs."""
        page = await self._page()
        out: dict[str, float] = {}

        for symbol in symbols:
            aliases = ALIASES.get(symbol, [symbol])
            found: float | None = None
            for alias in aliases:
                try:
                    locator = page.get_by_text(re.compile(r"^\s*" + re.escape(alias) + r"\s*$", re.I))
                    count = min(await locator.count(), 30)
                    for i in range(count):
                        item = locator.nth(i)
                        parent = item.locator("xpath=..")
                        for _ in range(3):
                            text_value = await self._text(parent)
                            if text_value and len(text_value) <= 140:
                                # Remove percentage values (payout) before extracting a quote.
                                cleaned = re.sub(r"\d+(?:[.,]\d+)?\s*%", " ", text_value)
                                tokens = re.findall(r"(?<!\d)(\d{1,8}(?:[.,]\d{1,8})?)(?!\d)", cleaned)
                                for token in tokens:
                                    value = self._parse_price(token)
                                    if value is None or value in {1.0, 5.0}:
                                        continue
                                    # Basic plausibility by instrument family. This also
                                    # prevents balance/stake/payout UI numbers from leaking in.
                                    compact = re.sub(r"[^A-Z0-9]", "", symbol.upper())
                                    plausible = True
                                    if compact.endswith("JPY") and not compact.startswith(("BTC", "ETH", "XAU", "XAG")):
                                        plausible = 50 <= value <= 500
                                    elif compact.startswith(("EUR", "GBP", "AUD", "NZD", "USD")) and "JPY" not in compact:
                                        plausible = 0.2 <= value <= 5
                                    elif compact.startswith("BTC"):
                                        plausible = 1000 <= value <= 1000000
                                    elif compact.startswith("ETH"):
                                        plausible = 100 <= value <= 100000
                                    elif compact.startswith("XAU"):
                                        plausible = 500 <= value <= 10000
                                    elif compact.startswith("XAG"):
                                        plausible = 5 <= value <= 500
                                    if plausible:
                                        found = value
                                        break
                                if found is not None:
                                    break
                            parent = parent.locator("xpath=..")
                        if found is not None:
                            break
                except Exception:
                    continue
                if found is not None:
                    break

            if found is not None:
                out[symbol] = found

        return out

    @staticmethod
    def _parse_money(raw: str) -> float | None:
        if not raw:
            return None
        cleaned = re.sub(r"[^0-9,.-]", "", raw)
        cleaned = re.sub(r"\.(?=\d{3}(?:\D|$))", "", cleaned).replace(",", ".")
        try:
            value = float(cleaned)
            return value
        except ValueError:
            return None

    async def _balance(self, page: Page) -> float | None:
        # 1) exact cloud selector when still valid
        cloud = self._cloud(page, "balance")
        if cloud is not None:
            value = self._parse_money(await self._text(cloud))
            if value is not None:
                return value

        # 2) stable account-area selectors used by the extension
        for loc in [
            page.locator(".account-resume .text-orange .countup-wrap span"),
            page.locator(".account-resume .text-orange"),
            page.locator(".text-orange .countup-wrap span"),
        ]:
            try:
                count = min(await loc.count(), 12)
                for i in range(count):
                    item = loc.nth(i)
                    if await item.is_visible():
                        value = self._parse_money(await self._text(item))
                        if value is not None:
                            return value
            except Exception:
                continue

        # 3) bounded fallback: only visible account-resume blocks
        accounts = page.locator(".account-resume")
        try:
            count = min(await accounts.count(), 12)
            for i in range(count):
                block = accounts.nth(i)
                if not await block.is_visible():
                    continue
                block_text = await self._text(block)
                match = re.search(r"R\$\s*[0-9.]+(?:,[0-9]{1,2})?", block_text, re.I)
                if match:
                    value = self._parse_money(match.group(0))
                    if value is not None:
                        return value
        except Exception:
            pass
        return None

    async def _account_label(self, page: Page) -> str | None:
        cloud = self._cloud(page, "demoBadge")
        if cloud is not None:
            value = await self._text(cloud)
            if value:
                return value

        candidates = page.locator(".account-resume")
        try:
            count = min(await candidates.count(), 12)
            for i in range(count):
                item = candidates.nth(i)
                if not await item.is_visible():
                    continue
                value = await self._text(item)
                if re.search(r"conta\s*(demo|principal)|demo|treino|practice|virtual", value, re.I):
                    return value
        except Exception:
            pass

        for pattern in (
            r"conta\s*demo",
            r"conta\s*principal",
            r"demo",
            r"treino",
            r"practice",
            r"virtual",
        ):
            try:
                loc = page.get_by_text(re.compile(pattern, re.I))
                count = min(await loc.count(), 8)
                for i in range(count):
                    item = loc.nth(i)
                    if await item.is_visible():
                        value = await self._text(item)
                        if value:
                            return value
            except Exception:
                continue
        return None

    async def _demo(self, page: Page) -> bool:
        label = await self._account_label(page)
        if not label:
            return False
        if re.search(r"conta\s*principal|principal", label, re.I):
            return False
        return bool(re.search(r"conta\s*demo|demo|treino|practice|virtual", label, re.I))

    @staticmethod
    def _is_five_minute_text(value: str) -> bool:
        text_value = " ".join((value or "").strip().split()).lower()
        if not text_value:
            return False
        patterns = (
            r"^5\s*(min|mins|minuto|minutos|m)$",
            r"^0?5:00$",
            r"^00:0?5$",
            r"^00:0?5:00$",
        )
        return any(re.fullmatch(pattern, text_value, re.I) for pattern in patterns)

    async def _expiry_minutes(self, page: Page) -> int | None:
        # 1) exact cloud selector when still valid
        cloud = self._cloud(page, "expiryDisplay")
        if cloud is not None:
            value = await self._text(cloud)
            if self._is_five_minute_text(value):
                return 5

        # 2) targeted trading controls only; no whole-page scan
        for selector in (
            ".layout_1 .icon-content .r-content",
            ".layout_1 [class*='r-content']",
            ".layout_1 .item .icon-content",
            ".layout_1 .item",
            ".layout_1 section:nth-of-type(2) > div",
            "section:nth-of-type(2) .icon-content .r-content",
        ):
            loc = page.locator(selector)
            try:
                count = min(await loc.count(), 24)
                for i in range(count):
                    item = loc.nth(i)
                    if not await item.is_visible():
                        continue
                    value = await self._text(item)
                    if self._is_five_minute_text(value):
                        return 5

                    # Some controls wrap the time with labels/icons.
                    for match in re.findall(
                        r"(?<!\d)(?:0?5:00|00:0?5(?::00)?|5\s*(?:min|mins|minuto|minutos|m))(?!\d)",
                        value,
                        re.I,
                    ):
                        if self._is_five_minute_text(match):
                            return 5
            except Exception:
                continue

        # 3) exact visible labels as a final fallback
        for regex in (
            re.compile(r"^\s*5\s*(min|mins|minuto|minutos|m)\s*$", re.I),
            re.compile(r"^\s*0?5:00\s*$", re.I),
            re.compile(r"^\s*00:0?5(?::00)?\s*$", re.I),
        ):
            try:
                loc = page.get_by_text(regex)
                count = min(await loc.count(), 10)
                for i in range(count):
                    if await loc.nth(i).is_visible():
                        return 5
            except Exception:
                continue
        return None

    async def health(self) -> PlatformHealth:
        try:
            page = await self._page()
            buy = await self._buy(page)
            sell = await self._sell(page)
            asset_button = await self._asset_button(page)
            current = await self._current_asset(page)
            current_price, price_source = await self._current_price(page, current)
            balance = await self._balance(page)
            account_label = await self._account_label(page)
            demo = bool(account_label and not re.search(r"principal", account_label, re.I) and re.search(r"demo|treino|practice|virtual", account_label, re.I))
            expiry = await self._expiry_minutes(page)
            return PlatformHealth(
                connected=True,
                demo_confirmed=demo,
                expiry_minutes=expiry,
                balance=balance,
                current_symbol=current,
                buy_ready=await self._visible(buy) and await buy.first.is_enabled(),
                sell_ready=await self._visible(sell) and await sell.first.is_enabled(),
                asset_switch_ready=await self._visible(asset_button),
                # The search field is normally hidden until the asset menu opens.
                # Full validation is done by probe_asset_controls() / doctor.
                search_ready=await self._visible(asset_button),
                message="Hezilex operacional" if demo and expiry == 5 else "Hezilex conectada; proteção DEMO/5m incompleta",
                details={
                    "url": page.url,
                    "cloud_selector_count": len(self.selectors),
                    "account_label": account_label,
                    "current_price": current_price,
                    "price_source": price_source,
                },
            )
        except Exception as exc:
            return PlatformHealth(connected=False, message=str(exc), details={"error": str(exc)})

    async def debug_core_readings(self) -> dict[str, Any]:
        page = await self._page()
        result: dict[str, Any] = {}
        for key in ("demoBadge", "balance", "expiryDisplay"):
            selector = self.selectors.get(key)
            entry: dict[str, Any] = {
                "selector": selector,
                "found": False,
                "visible": False,
                "text": None,
                "value": None,
                "html": None,
                "error": None,
            }
            if not selector:
                entry["error"] = "selector_missing"
                result[key] = entry
                continue
            try:
                loc = page.locator(selector)
                count = await loc.count()
                entry["count"] = count
                if count:
                    first = loc.first
                    entry["found"] = True
                    entry["visible"] = await first.is_visible()
                    try:
                        entry["text"] = " ".join((await first.inner_text()).split())
                    except Exception:
                        pass
                    try:
                        entry["value"] = await first.input_value()
                    except Exception:
                        pass
                    try:
                        raw_html = await first.evaluate("(el) => el.outerHTML")
                        entry["html"] = raw_html[:1200] if raw_html else None
                    except Exception:
                        pass
            except Exception as exc:
                entry["error"] = str(exc)
            result[key] = entry
        return result

    async def debug_expiry_candidates(self) -> dict[str, Any]:
        page = await self._page()
        candidates: list[dict[str, Any]] = []
        regions: list[dict[str, Any]] = []
        seen: set[str] = set()

        candidate_selectors = (
            ".layout_1 input",
            ".layout_1 select",
            ".layout_1 button",
            ".layout_1 [role='button']",
            ".layout_1 .r-content",
            ".layout_1 [class*='r-content']",
            ".layout_1 .icon-content",
            ".layout_1 .item",
            ".layout_1 section:nth-of-type(2) *",
        )

        for selector in candidate_selectors:
            try:
                loc = page.locator(selector)
                count = min(await loc.count(), 50)
                for i in range(count):
                    item = loc.nth(i)
                    if not await item.is_visible():
                        continue
                    data = await item.evaluate(
                        """(el) => {
                          const attrs = {};
                          for (const a of Array.from(el.attributes || []).slice(0, 16)) {
                            attrs[a.name] = a.value;
                          }
                          return {
                            tag: (el.tagName || '').toLowerCase(),
                            text: (el.innerText || el.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 500),
                            value: ('value' in el ? String(el.value ?? '') : null),
                            aria_label: el.getAttribute('aria-label'),
                            title: el.getAttribute('title'),
                            placeholder: el.getAttribute('placeholder'),
                            role: el.getAttribute('role'),
                            class_name: typeof el.className === 'string' ? el.className : '',
                            attrs,
                            html: (el.outerHTML || '').slice(0, 1800)
                          };
                        }"""
                    )
                    relevance = " ".join(
                        str(data.get(k) or "")
                        for k in ("text", "value", "aria_label", "title", "placeholder", "role", "class_name")
                    )
                    attrs_text = " ".join(
                        f"{k}={v}" for k, v in (data.get("attrs") or {}).items()
                    )
                    relevance = f"{relevance} {attrs_text}"

                    is_relevant = bool(
                        re.search(
                            r"(?<!\d)\d{1,2}:\d{2}(?::\d{2})?(?!\d)|\b\d+\s*(?:min|mins|minuto|minutos|m)\b|expir|tempo|time|duration",
                            relevance,
                            re.I,
                        )
                    )
                    interactive = data.get("tag") in {"input", "select", "button"}
                    has_useful_attrs = bool(
                        data.get("value")
                        or data.get("aria_label")
                        or data.get("title")
                        or data.get("placeholder")
                    )
                    if not (is_relevant or interactive or has_useful_attrs):
                        continue

                    sig = "|".join(
                        str(data.get(k) or "")
                        for k in ("tag", "text", "value", "aria_label", "title", "class_name")
                    )
                    if sig in seen:
                        continue
                    seen.add(sig)
                    data["source_selector"] = selector
                    data["source_index"] = i
                    candidates.append(data)
                    if len(candidates) >= 40:
                        break
                if len(candidates) >= 40:
                    break
            except Exception:
                continue

        for selector in (
            ".layout_1 section:nth-of-type(2)",
            ".layout_1",
            "section:nth-of-type(2)",
        ):
            try:
                loc = page.locator(selector)
                count = min(await loc.count(), 6)
                for i in range(count):
                    item = loc.nth(i)
                    if not await item.is_visible():
                        continue
                    data = await item.evaluate(
                        """(el) => ({
                          text: (el.innerText || el.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 1200),
                          html: (el.outerHTML || '').slice(0, 5000),
                          class_name: typeof el.className === 'string' ? el.className : ''
                        })"""
                    )
                    regions.append({
                        "selector": selector,
                        "index": i,
                        **data,
                    })
                    if len(regions) >= 4:
                        break
                if len(regions) >= 4:
                    break
            except Exception:
                continue

        return {
            "candidate_count": len(candidates),
            "candidates": candidates,
            "regions": regions,
        }

    @staticmethod
    def _safe_network_url(raw: str) -> str:
        try:
            parsed = urlsplit(str(raw or ""))
            if not parsed.scheme or not parsed.netloc:
                return str(raw or "")[:300]
            return f"{parsed.scheme}://{parsed.netloc}{parsed.path}"[:500]
        except Exception:
            return str(raw or "")[:300]

    @staticmethod
    def _safe_market_sample(raw: Any, limit: int = 900) -> str:
        if raw is None:
            return ""
        if isinstance(raw, bytes):
            text = raw.decode("utf-8", errors="ignore")
        else:
            text = str(raw)
        text = " ".join(text.replace("\r", " ").replace("\n", " ").split())
        text = re.sub(
            r"(?i)((?:authorization|cookie|password|secret|token|jwt|session|email|user[_-]?id|account[_-]?id)[^:=]{0,16}[:=])[^,} ]+",
            r"\\1[redacted]",
            text,
        )
        text = re.sub(
            r"eyJ[A-Za-z0-9_-]{16,}\\.[A-Za-z0-9_-]{16,}\\.[A-Za-z0-9_-]{8,}",
            "[jwt-redacted]",
            text,
        )
        return text[:limit]

    @staticmethod
    def _looks_like_market_payload(raw: str) -> bool:
        text = str(raw or "").lower()
        if not text:
            return False
        keywords = (
            "candle", "candlestick", "ohlc", "quote", "tick", "price",
            "open", "high", "low", "close", "bid", "ask", "symbol",
            "instrument", "asset", "market", "chart", "series",
        )
        if any(word in text for word in keywords):
            return True
        return len(re.findall(r"-?\\d+(?:\\.\\d+)?", text)) >= 5

    async def probe_market_transport(self, seconds: int = 15) -> dict[str, Any]:
        """Observe network traffic passively; never clicks or submits an order."""
        page = await self._page()
        seconds = max(5, min(int(seconds or 15), 30))
        current_symbol = await self._current_asset(page)

        websocket_urls: dict[str, str] = {}
        websocket_samples: list[dict[str, Any]] = []
        http_candidates: list[dict[str, Any]] = []
        resource_candidates: list[str] = []
        counters = {"ws_created": 0, "ws_frames": 0, "responses": 0, "market_samples": 0}
        pending: set[asyncio.Task] = set()

        try:
            resources = await page.evaluate(
                """() => performance.getEntriesByType('resource')
                  .map(x => String(x.name || ''))
                  .filter(Boolean)
                  .slice(-250)"""
            )
            for raw_url in resources or []:
                safe = self._safe_network_url(raw_url)
                low = safe.lower()
                if any(k in low for k in ("socket", "quote", "price", "chart", "candle", "market", "trade", "tick")):
                    if safe and safe not in resource_candidates:
                        resource_candidates.append(safe)
                if len(resource_candidates) >= 25:
                    break
        except Exception:
            pass

        session = await page.context.new_cdp_session(page)

        def on_ws_created(params: dict[str, Any]) -> None:
            counters["ws_created"] += 1
            request_id = str(params.get("requestId") or "")
            if request_id:
                websocket_urls[request_id] = self._safe_network_url(params.get("url") or "")

        def on_ws_frame(params: dict[str, Any]) -> None:
            counters["ws_frames"] += 1
            if len(websocket_samples) >= 20:
                return
            response = params.get("response") or {}
            sample = self._safe_market_sample(response.get("payloadData"))
            if not self._looks_like_market_payload(sample):
                return
            request_id = str(params.get("requestId") or "")
            websocket_samples.append({
                "url": websocket_urls.get(request_id) or "websocket:unknown",
                "opcode": response.get("opcode"),
                "sample": sample,
            })
            counters["market_samples"] += 1

        async def collect_response(params: dict[str, Any]) -> None:
            counters["responses"] += 1
            if len(http_candidates) >= 20:
                return
            response = params.get("response") or {}
            safe_url = self._safe_network_url(response.get("url") or "")
            resource_type = str(params.get("type") or "")
            mime = str(response.get("mimeType") or "")
            low_url = safe_url.lower()
            url_hint = any(
                k in low_url
                for k in ("quote", "price", "chart", "candle", "market", "trade", "tick", "history", "series")
            )
            if resource_type not in {"XHR", "Fetch"} and not url_hint:
                return

            item: dict[str, Any] = {
                "url": safe_url,
                "type": resource_type,
                "mime": mime[:120],
                "status": response.get("status"),
            }
            request_id = params.get("requestId")
            if request_id and (url_hint or "json" in mime.lower()):
                try:
                    body = await session.send("Network.getResponseBody", {"requestId": request_id})
                    if not body.get("base64Encoded"):
                        sample = self._safe_market_sample(body.get("body"))
                        if self._looks_like_market_payload(sample):
                            item["sample"] = sample
                            counters["market_samples"] += 1
                except Exception:
                    pass
            if url_hint or item.get("sample"):
                http_candidates.append(item)

        def on_response(params: dict[str, Any]) -> None:
            task = asyncio.create_task(collect_response(params))
            pending.add(task)
            task.add_done_callback(lambda done: pending.discard(done))

        session.on("Network.webSocketCreated", on_ws_created)
        session.on("Network.webSocketFrameReceived", on_ws_frame)
        session.on("Network.responseReceived", on_response)

        try:
            await session.send(
                "Network.enable",
                {
                    "maxTotalBufferSize": 5000000,
                    "maxResourceBufferSize": 1000000,
                    "maxPostDataSize": 0,
                },
            )
            await asyncio.sleep(seconds)
            if pending:
                await asyncio.gather(*list(pending), return_exceptions=True)
        finally:
            try:
                await session.detach()
            except Exception:
                pass

        return {
            "ok": True,
            "passive": True,
            "duration_seconds": seconds,
            "page_url": self._safe_network_url(page.url),
            "current_symbol": current_symbol,
            "counters": counters,
            "websocket_endpoints": list(dict.fromkeys(websocket_urls.values()))[:20],
            "websocket_samples": websocket_samples[:20],
            "http_candidates": http_candidates[:20],
            "resource_candidates": resource_candidates[:25],
        }

    async def probe_asset_controls(self) -> dict[str, Any]:
        page = await self._page()
        button = await self._asset_button(page)
        if not await self._visible(button):
            return {"ok": False, "button": False, "search": False, "message": "Seletor de ativo não encontrado."}
        try:
            search = await self._open_asset_menu(page)
            ok = await self._visible(search)
            return {
                "ok": ok,
                "button": True,
                "search": ok,
                "message": "Seletor e busca operacionais." if ok else "Busca não apareceu.",
            }
        except Exception as exc:
            return {"ok": False, "button": True, "search": False, "message": str(exc)}
        finally:
            await self._close_asset_menu(page)

    async def _open_asset_menu(self, page: Page) -> Locator:
        search = await self._asset_search(page)
        if await self._visible(search):
            return search
        button = await self._asset_button(page)
        if not await self._visible(button):
            raise RuntimeError("Seletor de ativo não encontrado.")
        await button.first.click()
        for _ in range(15):
            await page.wait_for_timeout(100)
            search = await self._asset_search(page)
            if await self._visible(search):
                return search
        raise RuntimeError("O seletor abriu, mas a busca de ativo não apareceu.")

    async def _close_asset_menu(self, page: Page) -> None:
        try:
            await page.keyboard.press("Escape")
            await page.wait_for_timeout(120)
        except Exception:
            pass

    async def _first_visible_text(self, page: Page, text: str) -> Locator | None:
        locator = page.get_by_text(text, exact=False)
        try:
            count = min(await locator.count(), 30)
            for i in range(count):
                item = locator.nth(i)
                if await item.is_visible():
                    return item
        except Exception:
            pass
        return None

    async def list_assets(self, symbols: list[str]) -> list[str]:
        page = await self._page()
        search = await self._open_asset_menu(page)
        available: list[str] = []
        try:
            for symbol in symbols:
                found = False
                for alias in ALIASES.get(symbol, [symbol]):
                    await search.fill(alias)
                    await page.wait_for_timeout(220)
                    option = await self._first_visible_text(page, alias)
                    if option is not None:
                        found = True
                        break
                if found:
                    available.append(symbol)
            await search.fill("")
            return available
        finally:
            await self._close_asset_menu(page)

    async def select_asset(self, symbol: str) -> bool:
        page = await self._page()
        current = (await self._current_asset(page) or "").lower()
        aliases = ALIASES.get(symbol, [symbol])
        if current and any(a.lower() in current or current in a.lower() for a in aliases):
            return True

        search = await self._open_asset_menu(page)
        try:
            for alias in aliases:
                await search.fill(alias)
                await page.wait_for_timeout(260)

                option = await self._first_visible_text(page, alias)
                if option is not None:
                    try:
                        await option.click()
                    except Exception:
                        await option.evaluate("(el) => el.click()")
                    await page.wait_for_timeout(550)
                    new_current = (await self._current_asset(page) or "").lower()
                    if new_current and any(
                        a.lower() in new_current or new_current in a.lower() for a in aliases
                    ):
                        return True

                # Keyboard fallback for search lists that highlight the first card.
                try:
                    await search.press("ArrowDown")
                    await search.press("Enter")
                    await page.wait_for_timeout(550)
                    new_current = (await self._current_asset(page) or "").lower()
                    if new_current and any(
                        a.lower() in new_current or new_current in a.lower() for a in aliases
                    ):
                        return True
                except Exception:
                    pass
            return False
        finally:
            await self._close_asset_menu(page)

    async def execute_demo(self, symbol: str, direction: str, payload: dict[str, Any]) -> dict[str, Any]:
        direction = direction.upper()
        if direction not in {"BUY", "SELL"}:
            raise RuntimeError("Direção inválida.")

        health = await self.health()
        if not health.demo_confirmed:
            raise RuntimeError("Bloqueado: conta DEMO não confirmada.")
        if health.expiry_minutes != 5:
            raise RuntimeError("Bloqueado: expiração de 5 minutos não confirmada.")

        if not await self.select_asset(symbol):
            raise RuntimeError(f"Não consegui selecionar {symbol}.")

        health2 = await self.health()
        if not health2.demo_confirmed or health2.expiry_minutes != 5:
            raise RuntimeError("Proteção DEMO/5m falhou após trocar o ativo.")

        page = await self._page()
        target = await (self._buy(page) if direction == "BUY" else self._sell(page))
        if not await self._visible(target) or not await target.first.is_enabled():
            raise RuntimeError("Botão de execução não está disponível.")

        before = health2.balance
        await target.first.click()
        return {
            "ok": True,
            "symbol": symbol,
            "direction": direction,
            "balanceBefore": before,
            "demo": True,
        }
