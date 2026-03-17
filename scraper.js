const { chromium } = require('playwright');
const readline = require('readline');
const fs = require('fs');
const path = require('path');
const ExcelJS = require('exceljs');

const config = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf-8'));

const ZEPTO_URL = 'https://www.zeptonow.com/';
const SLOW_MO = 100;
const NAVIGATION_TIMEOUT = 30000;
const ACTION_TIMEOUT = 15000;

/**
 * Prompt the user for input in the terminal.
 */
function askQuestion(query) {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    return new Promise((resolve) => {
        rl.question(query, (answer) => {
            rl.close();
            resolve(answer.trim());
        });
    });
}

/**
 * Set location on Zepto by entering a pincode and selecting the first suggestion.
 */
async function setLocation(page, pincode, area) {
    console.log(`\n--- Setting location to ${area} (${pincode}) ---`);

    await page.goto(ZEPTO_URL, { waitUntil: 'domcontentloaded', timeout: NAVIGATION_TIMEOUT });
    await page.waitForTimeout(3000);

    // Click the location button in the header
    const locationButton = page.locator('button.__4y7HY')
        .or(page.locator('button').filter({ hasText: /select location|change|deliver/i }))
        .first();

    try {
        await locationButton.waitFor({ state: 'visible', timeout: 10000 });
        await locationButton.click();
    } catch {
        console.log('  Using fallback click for location button...');
        const headerButtons = page.locator('header button');
        const count = await headerButtons.count();
        if (count > 0) {
            await headerButtons.first().click();
        }
    }

    await page.waitForTimeout(2000);

    // Find and fill the address/pincode search input
    const addressInput = page.locator('input[placeholder*="Search a new address"]')
        .or(page.locator('input[placeholder*="address" i]'))
        .first();

    try {
        await addressInput.waitFor({ state: 'visible', timeout: 8000 });
        await addressInput.click();
        await addressInput.fill('');
        await page.waitForTimeout(500);
        await addressInput.type(pincode, { delay: 100 });
    } catch {
        console.log('  Trying fallback for address input...');
        const inputs = page.locator('input[type="text"]:visible');
        const inputCount = await inputs.count();
        for (let i = 0; i < inputCount; i++) {
            await inputs.nth(i).click();
            await inputs.nth(i).fill('');
            await inputs.nth(i).type(pincode, { delay: 100 });
            break;
        }
    }

    // Wait for suggestions to load and click the first one
    await page.waitForTimeout(3000);

    // Use the exact verified selector for location suggestions
    const suggestion = page.locator('div.cIArQh').first();

    try {
        await suggestion.waitFor({ state: 'visible', timeout: 8000 });
        await suggestion.click();
        console.log(`  Selected first location suggestion for pincode ${pincode}`);
    } catch {
        // Fallback: try the user-provided deep selector
        console.log('  Trying fallback selectors for suggestion...');
        const fallbackSuggestion = page.locator('#zui-modal-undefined > div > div > div > div > div > div > div:nth-child(2) > div > div.__19N_A > div.qvMf2 > div > div:nth-child(1)')
            .or(page.locator('div[class*="qvMf2"] > div > div:nth-child(1)'))
            .first();

        try {
            await fallbackSuggestion.waitFor({ state: 'visible', timeout: 5000 });
            await fallbackSuggestion.click();
            console.log(`  Selected suggestion via fallback selector`);
        } catch {
            console.log(`  WARNING: Could not find suggestions for pincode ${pincode}.`);
        }
    }

    // Wait for location to be set
    await page.waitForTimeout(3000);

    // If there's a "Confirm" button, click it
    const confirmButton = page.getByRole('button', { name: /confirm|continue|done|save|proceed/i }).first();
    try {
        const isVisible = await confirmButton.isVisible();
        if (isVisible) {
            await confirmButton.click();
            console.log('  Confirmed location selection');
            await page.waitForTimeout(2000);
        }
    } catch {
        // No confirm button needed
    }

    console.log(`  Location set to ${area} (${pincode})`);
}

/**
 * Search for a product on Zepto.
 */
async function searchProduct(page, productName) {
    console.log(`  Searching for "${productName}"...`);

    // First try clicking the search link/bar
    const searchLink = page.locator('a[aria-label="Search for products"]')
        .or(page.locator('input[placeholder*="Search" i]'))
        .first();

    try {
        await searchLink.waitFor({ state: 'visible', timeout: 10000 });
        await searchLink.click();
        await page.waitForTimeout(1500);
    } catch {
        console.log('  Trying fallback search approach...');
    }

    // Now type in the search input
    const searchInput = page.locator('input[placeholder*="Search for over"]')
        .or(page.locator('input[placeholder*="Search" i]'))
        .or(page.locator('input[type="search"]'))
        .first();

    try {
        await searchInput.waitFor({ state: 'visible', timeout: 8000 });
        await searchInput.click();
        await page.waitForTimeout(500);
        await searchInput.fill('');
        await searchInput.type(productName, { delay: 50 });
        await page.keyboard.press('Enter');
    } catch {
        console.log('  Search input fallback: navigating directly...');
        await page.goto(`https://www.zeptonow.com/search?query=${encodeURIComponent(productName)}`, {
            waitUntil: 'domcontentloaded',
            timeout: NAVIGATION_TIMEOUT,
        });
    }

    // Wait for search results to load
    await page.waitForTimeout(4000);
    console.log(`  Search results loaded for "${productName}"`);
}

/**
 * Scrape the first N products from the current search results page.
 */
async function scrapeProducts(page, count = 5) {
    console.log(`  Scraping top ${count} products...`);

    const products = [];

    // Use the exact verified selector for product cards
    const productCards = page.locator('a.B4vNQ')
        .or(page.locator('a[href*="/pn/"]'));

    const totalCards = await productCards.count();
    const limit = Math.min(totalCards, count);

    if (limit === 0) {
        console.log('  No products found on this page.');
        return products;
    }

    for (let i = 0; i < limit; i++) {
        try {
            const card = productCards.nth(i);

            // Extract product name using verified selector
            let name = await card.locator('div.ch5GgP').first().textContent().catch(() => null);

            if (!name) {
                // Fallback: try other name selectors
                name = await card.locator('h5, h4, h3, p').first().textContent().catch(() => null);
            }

            if (!name) {
                const allText = await card.textContent().catch(() => '');
                const lines = allText.split('\n').map(l => l.trim()).filter(l => l.length > 3 && !/₹|add|cart/i.test(l));
                name = lines[0] || 'Unknown Product';
            }

            // Extract price using verified selector
            let price = await card.locator('span.cptQT7').first().textContent().catch(() => null);

            if (!price) {
                // Fallback: look for ₹ symbol
                const priceEls = card.locator('span, div').filter({ hasText: /₹/ });
                const priceCount = await priceEls.count();
                for (let p = 0; p < priceCount; p++) {
                    const priceText = await priceEls.nth(p).textContent().catch(() => '');
                    const priceMatch = priceText.match(/₹\s*\d+/);
                    if (priceMatch) {
                        price = priceMatch[0];
                        break;
                    }
                }
            }

            if (!price) price = 'N/A';

            // Extract quantity if available
            const quantityEl = card.locator('span, div, p').filter({ hasText: /\d+\s*(g|kg|ml|l|pack|pcs|unit)/i }).first();
            const quantity = await quantityEl.textContent().catch(() => '');

            const product = {
                name: name.trim(),
                price: price.trim(),
            };

            if (quantity) {
                product.quantity = quantity.trim();
            }

            products.push(product);
            console.log(`    ${i + 1}. ${product.name} - ${product.price}${product.quantity ? ' (' + product.quantity + ')' : ''}`);
        } catch (err) {
            console.log(`    Skipped product ${i + 1}: ${err.message}`);
        }
    }

    return products;
}

/**
 * Main execution flow.
 */
async function main() {
    // Accept product name from CLI argument (run.bat) or prompt interactively
    let productName = process.argv[2];

    if (!productName) {
        productName = await askQuestion('Enter the product to search for: ');
    }

    if (!productName) {
        console.log('No product name entered. Exiting.');
        process.exit(1);
    }

    console.log(`\nStarting Zepto scraper for "${productName}" across ${config.pincodes.length} Bangalore pincodes...\n`);

    const browser = await chromium.launch({
        headless: false,
        slowMo: SLOW_MO,
    });

    const context = await browser.newContext({
        viewport: { width: 1280, height: 720 },
        userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    });

    const page = await context.newPage();
    page.setDefaultTimeout(ACTION_TIMEOUT);
    page.setDefaultNavigationTimeout(NAVIGATION_TIMEOUT);

    const allResults = {
        searchTerm: productName,
        timestamp: new Date().toISOString(),
        results: [],
    };

    for (const { pincode, area } of config.pincodes) {
        try {
            // Set location
            await setLocation(page, pincode, area);

            // Search for product
            await searchProduct(page, productName);

            // Scrape products
            const products = await scrapeProducts(page, 5);

            allResults.results.push({
                pincode,
                area,
                productsFound: products.length,
                products,
            });

            console.log(`  => Scraped ${products.length} products for ${area} (${pincode})\n`);
        } catch (err) {
            console.error(`  ERROR for ${area} (${pincode}): ${err.message}`);
            allResults.results.push({
                pincode,
                area,
                productsFound: 0,
                products: [],
                error: err.message,
            });
        }
    }

    // Ensure output directory exists
    const outputDir = path.join(__dirname, 'output');
    if (!fs.existsSync(outputDir)) {
        fs.mkdirSync(outputDir, { recursive: true });
    }

    // Save results to JSON
    const dateStr = new Date().toISOString().split('T')[0];
    const safeProductName = productName.replace(/[^a-zA-Z0-9]/g, '_').toLowerCase();
    const jsonPath = path.join(outputDir, `${safeProductName}_${dateStr}.json`);
    fs.writeFileSync(jsonPath, JSON.stringify(allResults, null, 2), 'utf-8');

    // Export to Excel
    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'Zepto Scraper';
    workbook.created = new Date();

    const sheet = workbook.addWorksheet('Products');

    // Define columns
    sheet.columns = [
        { header: 'Pincode', key: 'pincode', width: 12 },
        { header: 'Area', key: 'area', width: 30 },
        { header: 'Product Name', key: 'name', width: 45 },
        { header: 'Price', key: 'price', width: 12 },
        { header: 'Quantity', key: 'quantity', width: 20 },
    ];

    // Style the header row
    sheet.getRow(1).font = { bold: true };
    sheet.getRow(1).fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FF4F46E5' },
    };
    sheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };

    // Add data rows
    for (const result of allResults.results) {
        if (result.products.length === 0) {
            sheet.addRow({
                pincode: result.pincode,
                area: result.area,
                name: result.error ? `Error: ${result.error}` : 'No products found',
                price: '-',
                quantity: '-',
            });
        } else {
            for (const product of result.products) {
                sheet.addRow({
                    pincode: result.pincode,
                    area: result.area,
                    name: product.name,
                    price: product.price,
                    quantity: product.quantity || '-',
                });
            }
        }
    }

    // Add summary sheet
    const summarySheet = workbook.addWorksheet('Summary');
    summarySheet.columns = [
        { header: 'Metric', key: 'metric', width: 30 },
        { header: 'Value', key: 'value', width: 30 },
    ];
    summarySheet.getRow(1).font = { bold: true };
    summarySheet.addRow({ metric: 'Search Term', value: productName });
    summarySheet.addRow({ metric: 'Date', value: dateStr });
    summarySheet.addRow({ metric: 'Total Pincodes', value: allResults.results.length });
    summarySheet.addRow({ metric: 'Total Products Scraped', value: allResults.results.reduce((sum, r) => sum + r.productsFound, 0) });

    const excelPath = path.join(outputDir, `${safeProductName}_${dateStr}.xlsx`);
    await workbook.xlsx.writeFile(excelPath);

    console.log(`\n=== Scraping complete ===`);
    console.log(`Excel saved to: ${excelPath}`);
    console.log(`JSON saved to: ${jsonPath}`);
    console.log(`Total pincodes processed: ${allResults.results.length}`);
    console.log(`Total products scraped: ${allResults.results.reduce((sum, r) => sum + r.productsFound, 0)}`);

    await browser.close();
}

main().catch((err) => {
    console.error('Fatal error:', err);
    process.exit(1);
});
