"""Stamps index.html with a version tag for every script and the stylesheet.

GitHub Pages lets browsers cache each file for 10 minutes. Right after a deploy a browser
can then run new files next to old ones and break. index.html carries an import map that
gives every module a ?v=<hash> address (and the stylesheet the same tag), so each release
is fetched as a whole. The hash comes from the files' contents, so it changes only when
they do.

    python tools/stamp.py          rewrite index.html
    python tools/stamp.py --check  exit 1 if index.html is out of date (the tests run this)
"""

import hashlib
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
INDEX = ROOT / "index.html"
START = "<!-- stamp:start (written by tools/stamp.py) -->"
END = "<!-- stamp:end -->"


def stamped_block():
    files = sorted((ROOT / "js").glob("*.js")) + [ROOT / "css" / "app.css"]
    digest = hashlib.sha256()
    for f in files:
        digest.update(f.name.encode())
        digest.update(f.read_bytes().replace(b"\r\n", b"\n"))
    v = digest.hexdigest()[:10]
    imports = ",\n".join(f'  "./js/{f.name}": "./js/{f.name}?v={v}"' for f in files if f.suffix == ".js")
    return (
        f"{START}\n"
        f'<script type="importmap">\n{{"imports": {{\n{imports}\n}}}}\n</script>\n'
        f'<link rel="stylesheet" href="css/app.css?v={v}">\n'
        f'<script type="module" src="js/main.js?v={v}"></script>\n'
        f"{END}"
    )


def main():
    html = INDEX.read_text(encoding="utf-8")
    pattern = re.compile(re.escape(START) + ".*?" + re.escape(END), re.S)
    if not pattern.search(html):
        sys.exit("index.html has no stamp markers")
    new = pattern.sub(lambda _: stamped_block(), html)
    if "--check" in sys.argv:
        if new != html:
            print("FAIL index.html is out of date: run python tools/stamp.py")
            sys.exit(1)
        return
    if new != html:
        INDEX.write_text(new, encoding="utf-8", newline="\n")
        print("index.html stamped")
    else:
        print("index.html already up to date")


main()
