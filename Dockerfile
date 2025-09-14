# Stage 1: Build the frontend assets
FROM node:20-slim as build
WORKDIR /app
COPY package*.json ./
RUN npm install
COPY . .
RUN npm run build

# Stage 2: Setup the production server
FROM node:20-slim
WORKDIR /app
COPY package*.json ./
# Install only the 'dependencies' from package.json, not 'devDependencies'
RUN npm install --omit=dev
# Copy the built frontend assets from the 'build' stage
COPY --from=build /app/dist ./dist
# Copy the server file
COPY server.js .

# Expose the port the server will run on
EXPOSE 8080
# The command to start the server
CMD [ "npm", "start" ]