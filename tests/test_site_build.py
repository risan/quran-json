"""Checks for the assembled site after `npm run site -- --no-cdn` has run."""

from __future__ import annotations

import json
import re
from pathlib import Path
from xml.etree import ElementTree

import pytest

REPOSITORY = Path(__file__).parents[1]
ASSEMBLED = REPOSITORY / ".build" / "assembled"

#: Local targets a page or stylesheet points at: href/src attributes and CSS url().
LOCAL_URL = re.compile(r"""(?:href|src)="(/[^"#?]*)"|url\(["']?(/[^"')?#]*)["']?\)""")
FRAGMENT = re.compile(r'''href="#([^"]+)"''')


def _tree() -> Path:
    if not ASSEMBLED.is_dir():
        pytest.skip("run `npm run site -- --no-cdn` before assembled-site checks")

    return ASSEMBLED


def _targets(path: Path) -> set[str]:
    text = path.read_text(encoding="utf-8")

    return {match.group(1) or match.group(2) for match in LOCAL_URL.finditer(text)}


def _resolves(tree: Path, url: str) -> bool:
    target = tree / url.lstrip("/")

    return target.is_file() or (target / "index.html").is_file()


def test_astro_adds_only_its_own_files() -> None:
    tree = _tree()

    assert (tree / "index.html").is_file()
    assert (tree / "404.html").is_file()
    assert (tree / "app" / "index.html").is_file()
    assert (tree / "favicon.svg").is_file()
    assert list((tree / "_astro").glob("*.js"))
    assert list((tree / "_astro").glob("*.css"))
    assert (tree / "fonts" / "amiri-regular.woff2").is_file()
    assert (tree / "fonts" / "sources.json").is_file()


def test_pages_name_the_social_image_and_icons_at_the_new_address() -> None:
    tree = _tree()

    for icon in ("favicon.ico", "apple-touch-icon.png", "og.png"):
        assert (tree / icon).is_file(), icon

    for page, address in (("index.html", "/"), ("app/index.html", "/app/")):
        html = (tree / page).read_text(encoding="utf-8")

        assert f'<meta property="og:url" content="https://quran.datatins.com{address}">' in html
        assert '<meta property="og:image" content="https://quran.datatins.com/og.png">' in html

    assert "og:image" not in (tree / "404.html").read_text(encoding="utf-8")


def test_the_sitemap_lists_every_page_and_robots_names_it() -> None:
    tree = _tree()
    names = {"s": "http://www.sitemaps.org/schemas/sitemap/0.9"}
    sitemap = ElementTree.parse(tree / "sitemap.xml")
    listed = [location.text for location in sitemap.findall("./s:url/s:loc", names)]
    canonical = [
        address
        for page in tree.rglob("*.html")
        for address in re.findall(
            r'<link rel="canonical" href="([^"]+)"', page.read_text(encoding="utf-8")
        )
    ]

    assert canonical
    assert sorted(listed) == sorted(canonical)
    assert (tree / "robots.txt").read_text(encoding="utf-8").split("\n") == [
        "User-agent: *",
        "Allow: /",
        "",
        "Sitemap: https://quran.datatins.com/sitemap.xml",
        "",
    ]


def test_every_page_links_the_icons() -> None:
    tree = _tree()

    for page in ("index.html", "app/index.html", "404.html"):
        html = (tree / page).read_text(encoding="utf-8")

        assert '<link rel="icon" href="/favicon.ico" sizes="32x32">' in html, page
        assert '<link rel="icon" type="image/svg+xml" href="/favicon.svg">' in html, page
        assert '<link rel="apple-touch-icon" href="/apple-touch-icon.png">' in html, page


def test_the_interface_fonts_ship_their_licence() -> None:
    """OFL requires the licence and copyright notice to travel with the font."""
    tree = _tree()
    page = (tree / "index.html").read_text(encoding="utf-8")

    for name in ("schibsted-grotesk.OFL.txt", "fragment-mono.OFL.txt"):
        licence = (tree / "fonts" / name).read_text(encoding="utf-8")

        assert "SIL OPEN FONT LICENSE" in licence, name
        assert licence.startswith("Copyright"), name
        assert f'href="/fonts/{name}"' in page, name


def test_the_data_tree_is_published_byte_for_byte() -> None:
    tree = _tree()
    data = tree.parent / "data"
    files = [path for path in data.rglob("*") if path.is_file()]

    assert files
    for path in files:
        relative = path.relative_to(data)

        assert (tree / relative).read_bytes() == path.read_bytes(), relative


def test_old_site_paths_are_gone() -> None:
    tree = _tree()

    for old in ("assets", "app/fonts.json", "app/app.js", "app/app.css", "_site"):
        assert not (tree / old).exists(), old


def test_the_coverage_report_is_never_published() -> None:
    tree = _tree()

    assert not list(tree.rglob("fonts.json"))
    assert not (tree.parent / "data" / "fonts.json").exists()
    assert (tree.parent / "fonts.json").is_file()


def test_the_romanisation_report_is_built_but_never_published() -> None:
    tree = _tree()
    report = tree.parent / "romanize-report.md"

    assert report.is_file()
    assert "## Every non-matching verse" in report.read_text(encoding="utf-8")
    assert not list(tree.rglob("romanize-report*"))


def test_every_local_link_and_asset_resolves() -> None:
    tree = _tree()
    sources = [tree / "index.html", tree / "404.html", tree / "app" / "index.html"]
    sources.extend((tree / "_astro").glob("*.css"))

    for source in sources:
        for url in _targets(source):
            assert _resolves(tree, url), f"{source.relative_to(tree)} points at missing {url}"


def test_only_the_404_page_reports_a_missing_page() -> None:
    tree = _tree()

    for page in ("404.html", "index.html", "app/index.html"):
        html = (tree / page).read_text(encoding="utf-8")
        trackers = re.findall(r"<script[^>]*data-site=[^>]*>", html)

        assert trackers == [
            '<script defer src="https://patrol.risanb.com/script.js"'
            ' data-site="quran.datatins.com"'
            + (' data-auto="false" data-missing>' if page == "404.html" else ">")
        ], page


def test_unknown_addresses_get_the_404_page() -> None:
    config = (REPOSITORY / "cloudflare.config.ts").read_text(encoding="utf-8")

    assert re.search(r"notFoundHandling: '404-page'", config, re.MULTILINE)


def test_in_page_links_point_at_ids_that_exist() -> None:
    page = (_tree() / "index.html").read_text(encoding="utf-8")
    ids = set(re.findall(r'id="([^"]+)"', page))

    assert {match.group(1) for match in FRAGMENT.finditer(page)} <= ids


def test_the_docs_page_is_rendered_from_the_published_catalogue() -> None:
    tree = _tree()
    manifest = json.loads((tree / "manifest.json").read_text(encoding="utf-8"))
    translations = json.loads((tree / "translations" / "index.json").read_text(encoding="utf-8"))
    page = (tree / "index.html").read_text(encoding="utf-8")

    assert "{{" not in page
    for script in manifest["scripts"]:
        assert f"<code>{script['id']}</code>" in page, script["id"]
        assert _resolves(tree, script["path"])
    for edition in translations["editions"]:
        assert edition["path"] in page, edition["path"]
        assert _resolves(tree, edition["files"]["quran"])
    for anchor in (
        "quick-start",
        "endpoints",
        "scripts",
        "translations",
        "transliteration",
        "audio",
        "sources",
        "changes",
    ):
        assert f'id="{anchor}"' in page, anchor


def test_the_reader_island_receives_the_measured_fonts() -> None:
    """The reader limits font choices per script from coverage embedded at build time."""
    tree = _tree()
    page = (tree / "app" / "index.html").read_text(encoding="utf-8")

    assert "client:only" in page or "astro-island" in page
    assert "&quot;usable&quot;" in page or '"usable"' in page
