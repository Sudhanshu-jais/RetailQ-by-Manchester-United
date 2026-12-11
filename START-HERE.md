# Start here

Read [PS.md](PS.md) and choose one retail decision. The original source file is included in `data/raw/online_retail_II.zip`.

1. Extract the inner ZIP to a working folder and open `online_retail_II.xlsx`. It has two worksheets. Inspect both when making claims about the full period.
2. Start with a small sample. Check whether you are counting invoice lines, distinct invoices, or identified customers. Look at missing IDs and how cancellations are recorded before ranking products or customers.
3. Decide what to keep or exclude and preserve the original workbook. A spreadsheet, Python notebook, or your own app is fine. See [IDEAS.md](IDEAS.md) for examples and [README.md](README.md) for source details.

For the optional browser brief, run `python -m http.server 8000 --bind 127.0.0.1` from this folder and open [Retail Data Challenge](http://127.0.0.1:8000/).
