FROM node:24-alpine
WORKDIR /app
COPY package.json index.html favicon.svg styles.css app.js theme.js legacy-worker.js portfolio.js assets.js settings.js cash-ledger.js migrate-cash.js database.js prices.js quote-status.js providers.js bankier.js bossa.js yahoo.js quote-collector.js quote-schedule.js quote-schedule-store.js valuation-history.js valuation-chart.js server.js ./
RUN mkdir -p /app/data && chown -R node:node /app
USER node
ENV PORT=3000 DATA_DIR=/app/data
EXPOSE 3000
CMD ["node", "server.js"]
