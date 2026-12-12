FROM python:3.13-slim

RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl git ffmpeg \
    && rm -rf /var/lib/apt/lists/*

# Non-root user
RUN useradd -m app
USER app
WORKDIR /home/app
ENV PATH=/home/app/.local/bin:$PATH

# uv, then Agent Reach pinned to a reviewed commit (never the unrelated PyPI package of the same name)
RUN curl -LsSf https://astral.sh/uv/install.sh | sh
ARG AGENT_REACH_REF=3bf3f00078d32d023b3ee150906e7cd006312e8a
RUN uv tool install "git+https://github.com/Panniantong/Agent-Reach@${AGENT_REACH_REF}" && agent-reach setup >/dev/null

COPY --chown=app requirements.txt server.py ./
RUN uv venv .venv && uv pip install --python .venv/bin/python -r requirements.txt

ENV PORT=8000
EXPOSE 8000
HEALTHCHECK CMD curl -fs http://localhost:${PORT}/healthz || exit 1
CMD [".venv/bin/python", "server.py"]
