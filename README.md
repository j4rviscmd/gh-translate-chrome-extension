# gh-translate-chrome-extension

Chrome extension that translates GitHub issue content in-page using Chrome's
built-in Translator API. No external services, no API keys.

## Requirements

- Chrome 138+ (desktop). The Translator API is not available on mobile or
  other browsers.

## Install (local, unpacked)

1. Open `chrome://extensions`
2. Enable "Developer mode"
3. "Load unpacked" and select this repository's directory

## Usage

- **Toolbar popup**: toggle page translation, disable the extension on the
  current repository or manage disabled `owner/repo` / `owner/*` rules,
  pick the language pair (from → to), turn auto-translate on page load
  on/off, choose which areas to translate (title / body & comments / list
  titles) separately for issues, pull requests, Projects, and READMEs
  (content only), and show or hide the input helper button.
- **Bottom-right button on issue/PR pages**: opens an input box. Type in
  your language, get the translated text (reverse direction), copy it into
  the comment box.

Language packs are downloaded by Chrome on first use of a language pair;
download progress is shown near the bottom-right button. Text already in the
output language is detected (Chrome's LanguageDetector, extra model download
on first use) and left untranslated.

## Scope

Issue details and issue lists, PR conversation tabs and PR lists, and the
README rendered on repository overview pages (repo root and `/tree`
views). Other PR tabs (files, commits), markdown file blob views, wikis
and releases are out of scope by design.

## Icon

The extension icon (`icons/`) is a mascot-badge illustration.
`icons/icon-source.png` is the original artwork; the 16/32/48/128 px PNGs are
rendered from it (white background removed, corners transparent).
