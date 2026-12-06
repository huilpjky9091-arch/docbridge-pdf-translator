FROM python:3.12-slim

WORKDIR /app

ENV HOME=/app
ENV XDG_DATA_HOME=/app/.data
ENV PORT=7860

# Install Python dependencies
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Pre-download the English -> Thai Argos Translate model at build time
RUN python -c "import argostranslate.package; argostranslate.package.update_package_index(); pkgs = argostranslate.package.get_available_packages(); pkg = next(p for p in pkgs if p.from_code == 'en' and p.to_code == 'th'); argostranslate.package.install_from_path(pkg.download())"

# Copy application files
COPY app.py .
COPY static ./static

# Hugging Face Spaces runs as a non-root user (UID 1000)
RUN chmod -R 777 /app

EXPOSE 7860

CMD ["uvicorn", "app:app", "--host", "0.0.0.0", "--port", "7860"]
