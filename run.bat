@echo off
title Zepto Price Scraper
echo ============================================
echo         Zepto Price Scraper - Bangalore
echo ============================================
echo.

set /p PRODUCT="Enter the product to search for: "

if "%PRODUCT%"=="" (
    echo No product entered. Exiting.
    pause
    exit /b 1
)

echo.
echo Starting scraper for "%PRODUCT%"...
echo.

cd /d "%~dp0"
node scraper.js "%PRODUCT%"

echo.
echo ============================================
echo Scraping complete. Check results.json
echo ============================================
pause
