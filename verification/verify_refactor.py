
from playwright.sync_api import sync_playwright
import time

def verify_app():
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        page = browser.new_page()

        # Navigate to the app (using the python http server started on 8080)
        page.goto("http://localhost:8080/index.html")

        # Wait for the "DONE." status which indicates processing is finished
        page.wait_for_selector("#statusMsg:has-text('DONE.')", timeout=10000)

        # Take a screenshot
        page.screenshot(path="verification/verification.png")

        browser.close()

if __name__ == "__main__":
    verify_app()
