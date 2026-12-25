# The advice service. Build from the top folder:  docker build -f advice/Dockerfile -t stokzo-advice .
FROM python:3.13-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /app
COPY advice/requirements.txt ./advice/
RUN pip install --no-cache-dir --require-hashes --only-binary :all: -r advice/requirements.txt && useradd --system --no-create-home advice
COPY config ./config
COPY advice ./advice
USER advice
EXPOSE 8100
HEALTHCHECK --interval=30s --timeout=4s CMD ["python", "-c", "import os,urllib.request; urllib.request.urlopen(f\"http://127.0.0.1:{os.environ.get('ADVICE_PORT', '8100')}/healthz\", timeout=3)"]
CMD ["python", "-m", "advice"]
