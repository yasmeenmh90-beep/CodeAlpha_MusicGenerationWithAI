"""Download the GeneralUser GS SoundFont used by SonataAI's sampled sound engine.

GeneralUser GS v2.0.3 by S. Christian Collins. Its license (copied next to the
bank as soundfonts/GeneralUser-GS-LICENSE.txt) permits use in software projects
and music creation, private or commercial, and allows modification. The author
notes that the origin of some third-party samples cannot be verified with 100%
certainty; review that notice before shipping a commercial product.

The bank (~32 MB) is not committed to git. Without it, SonataAI falls back to
its built-in synthesized instruments and labels the output accordingly.

Usage:  python scripts/fetch_soundfont.py
"""
import hashlib
import sys
import urllib.request
from pathlib import Path

COMMIT = "684543d5e5efaef08d02be50dcda8d552478fa60"
BASE = f"https://raw.githubusercontent.com/mrbumpy409/GeneralUser-GS/{COMMIT}"
FILES = {
    "GeneralUser-GS.sf2": (f"{BASE}/GeneralUser-GS.sf2", "9575028c7a1f589f5770fccc8cff2734566af40cd26ed836944e9a5152688cfe"),
    "GeneralUser-GS-LICENSE.txt": (f"{BASE}/documentation/LICENSE.txt", None),
}
TARGET = Path(__file__).resolve().parent.parent / "soundfonts"


def main() -> int:
    TARGET.mkdir(exist_ok=True)
    for name, (url, digest) in FILES.items():
        path = TARGET / name
        if not path.is_file():
            print(f"Downloading {url}")
            tmp = path.with_suffix(path.suffix + ".part")
            urllib.request.urlretrieve(url, tmp)
            tmp.replace(path)
        if digest:
            actual = hashlib.sha256(path.read_bytes()).hexdigest()
            if actual != digest:
                path.unlink()
                print(f"Checksum mismatch for {name}: {actual}", file=sys.stderr)
                return 1
        print(f"Ready: {path}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
