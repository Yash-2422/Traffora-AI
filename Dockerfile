# Traffora-AI backend: FastAPI orchestrator + SUMO + the three agents, in one container.
# NOT built or run by the author (no Docker in the development sandbox): build it once locally before relying on it.
FROM python:3.10-slim

ENV PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1
WORKDIR /app

COPY deploy/requirements-deploy.txt deploy/requirements-deploy.txt
RUN pip install -r deploy/requirements-deploy.txt

# eclipse-sumo bundles the SUMO binaries; point SUMO_HOME at them for traci/sumolib.
RUN python -c "import sumo; print(sumo.SUMO_HOME)" > /sumo_home.txt
ENV SUMO_HOME_FILE=/sumo_home.txt

COPY backend backend
COPY simulation simulation
COPY datasets datasets

EXPOSE 8000
# ONE worker on purpose: the orchestrator holds the single shared SUMO session in memory.
CMD ["sh", "-c", "export SUMO_HOME=$(cat /sumo_home.txt); export PATH=$SUMO_HOME/bin:$PATH; exec uvicorn backend.orchestrator.api:app --host 0.0.0.0 --port ${PORT:-8000} --workers 1"]
