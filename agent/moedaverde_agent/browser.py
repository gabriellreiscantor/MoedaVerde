from __future__ import annotations

from playwright.async_api import Browser, Page, Playwright, async_playwright

class BrowserSession:
    def __init__(self, cdp_url: str):
        self.cdp_url = cdp_url
        self._pw: Playwright | None = None
        self._browser: Browser | None = None

    async def connect(self) -> None:
        if self._browser and self._browser.is_connected():
            return
        self._pw = await async_playwright().start()
        self._browser = await self._pw.chromium.connect_over_cdp(self.cdp_url)

    async def page(self) -> Page:
        await self.connect()
        assert self._browser is not None
        pages = [p for ctx in self._browser.contexts for p in ctx.pages]
        for p in pages:
            if "hezilex.com" in p.url and "/traderoom" in p.url:
                return p
        for p in pages:
            if "hezilex.com" in p.url:
                return p
        raise RuntimeError("Abra a Traderoom da Hezilex no Chrome iniciado pelo MoedaVerde.")

    async def close(self) -> None:
        # Important: this Agent attaches to the user's Chrome via CDP.
        # Do not call browser.close(), because that would close the real Chrome window.
        if self._pw:
            await self._pw.stop()
        self._browser = None
        self._pw = None
