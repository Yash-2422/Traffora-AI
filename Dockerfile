# Traffora-AI backend: FastAPI orchestrator + SUMO + the three agents, in one container.
# Python 3.12 because scikit-learn 1.9.1 (the version TrafficMind's models were saved with) needs Python >= 3.11.
# First build attempt on 3.10 failed for exactly that reason; this version has not been built yet.
FROM python:3.12-slim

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