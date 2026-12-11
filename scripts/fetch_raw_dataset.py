"""Download the official UCI Online Retail II archive without transforming it."""

from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.request import urlopen
from zipfile import ZipFile

URL = "https://archive.ics.uci.edu/static/public/502/online+retail+ii.zip"
DESTINATION = Path(__file__).resolve().parents[1] / "data" / "raw" / "online_retail_II.zip"


def main() -> None:
    DESTINATION.parent.mkdir(parents=True, exist_ok=True)
    print(f"Fetching the original UCI archive: {URL}")
    with NamedTemporaryFile(dir=DESTINATION.parent, suffix=".zip", delete=False) as stream:
        temporary = Path(stream.name)
    try:
        with urlopen(URL, timeout=120) as response, temporary.open("wb") as output:
            while chunk := response.read(1024 * 1024):
                output.write(chunk)
        with ZipFile(temporary) as archive:
            if archive.namelist() != ["online_retail_II.xlsx"] or archive.testzip() is not None:
                raise ValueError("The download does not match the expected UCI workbook archive.")
        temporary.replace(DESTINATION)
    finally:
        temporary.unlink(missing_ok=True)
    print(f"Saved the unmodified archive to {DESTINATION}")
    print("No extraction, cleaning, or preprocessing was performed.")


if __name__ == "__main__":
    main()
