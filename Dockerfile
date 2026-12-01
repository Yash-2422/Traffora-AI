# Traffora-AI backend: FastAPI orchestrator + SUMO + the three agents, in one container.
# Python 3.12 because scikit-learn 1.9.1 (the version TrafficMind's models were saved with) needs Python >= 3.11.
# First build attempt on 3.10 failed for exactly that reason; the libX11 fix below came from a real Render log.
FROM python:3.12-slim

ENV PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1
WORKDIR /app

# The eclipse-sumo binary links against X11/OpenGL libraries even when run headless.
# Without these Render logs "libX11.so.6: cannot open shared object file" and SUMO exits at once.
RUN apt-get update && apt-get install -y --no-install-recommends \
        libx11-6 libxext6 libxrender1 libxrandr2 libxcursor1 libxi6 libxft2 \
        libgl1 libglu1-mesa libfontconfig1 libfreetype6 \
        libatomic1 libgomp1 libsm6 libice6 libxcb1 \
    && rm -rf /var/lib/apt/lists/*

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