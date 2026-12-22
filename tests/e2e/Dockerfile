FROM mcr.microsoft.com/playwright:v1.62.1-noble
WORKDIR /suite
COPY package*.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY live/*.mjs bi/bi.mjs ./
CMD ["node", "suite.mjs"]
