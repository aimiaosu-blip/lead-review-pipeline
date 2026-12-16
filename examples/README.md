# B2B lead enrichment with structured outputs

Open [the notebook](b2b_lead_enrichment.ipynb) to read the saved output. It shows how to check notes against one account, retry an unsupported claim, and preserve a CRM conflict for review.

To replay it, select a Python 3.12 Jupyter kernel and install the dependencies in that kernel.

```python
%pip install "instructor==1.18.0" httpx
```

Run all cells in order. A local HTTP transport supplies two fixed responses. The notebook needs no API key, sends no requests to a provider and writes nothing to a CRM. It runs separately from the Node.js batch evaluation.
