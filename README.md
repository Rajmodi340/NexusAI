# 🌌 NexusAI – Multi-Agent AI Assistant & Workspace

NexusAI is a production-grade, state-of-the-art microservices-based web application that orchestrates stateful multi-agent workflows using **LangGraph** and **LangChain**. Built on a modular, decentralized architecture, the platform offers a unified AI assistant workspace capable of software development sandbox execution, real-time web search, visual content synthesis, document parser RAG, and document builder engines.

The project is fully integrated with a cookie-based session management system powered by **Redis** and **Firebase Admin SDK**, alongside a payment processing system via **Razorpay** to manage subscription-based credits and rate limits.

---

## 🏗️ System Architecture

NexusAI uses an API Gateway pattern to expose a microservices cluster. This design ensures that security, rate-limiting, and identity propagation are handled centrally before requests reach the downstream AI and business services.

```mermaid
graph TD
    %% Clients
    Client[React Frontend] -->|HTTP Requests / Cookies| GW[API Gateway]

    %% Infrastructure Shared Cache
    GW -->|Validate Session / Token| Redis[(Redis Session Cache)]

    %% Microservices Routing
    GW -->|Proxy Auth /login| AuthSvc[Auth Service]
    GW -->|Proxy /api/chat| ChatSvc[Chat Service]
    GW -->|Proxy /api/agent| AgentSvc[Agent Service]
    GW -->|Proxy /api/billing| BillSvc[Billing Service]

    %% Service Datastores
    AuthSvc -->|Mongoose| Mongo[(MongoDB - Users & Plans)]
    ChatSvc -->|Mongoose| Mongo
    BillSvc -->|Mongoose| Mongo
    AgentSvc -->|Mongoose| Mongo
    
    %% Auth Interactions
    AuthSvc -->|Verify ID Token| Firebase[Firebase Admin SDK]
    BillSvc -->|Verify Signature| Razorpay[Razorpay API]
    BillSvc -->|Internal Patch: Update Credits| AuthSvc

    %% Agent Service Pipelines
    AgentSvc -->|Redis Memory Cache| Redis
    AgentSvc -->|LangGraph Orchestrator| LangGraph[Supervisor / Router Node]
    
    %% LangGraph Agents & Tool Integrations
    LangGraph --> ChatAgent[Chat Agent]
    LangGraph --> CodingAgent[Coding Agent]
    LangGraph --> SearchAgent[Search Agent]
    LangGraph --> PDFAgent[PDF Generation Agent]
    LangGraph --> PPTAgent[PPT Generation Agent]
    LangGraph --> ImageAgent[Image Gen Agent]
    LangGraph --> VisionAgent[Vision Agent]
    LangGraph --> PDFRagAgent[PDF RAG Agent]

    %% Agent Integrations
    SearchAgent -->|Web Search| Tavily[Tavily Search API]
    ImageAgent -->|Generate Image| Pollinations[Pollinations AI API]
    ImageAgent -->|Upload Buffer| S3[(AWS S3 Bucket)]
    PDFAgent -->|Generate PDFKit| S3
    PPTAgent -->|Generate PPTXGenJS| S3
    PDFRagAgent -->|Split & Index| Qdrant[(Qdrant Vector Database)]
    PDFRagAgent -->|Parse Text| PDFParse[pdf-parse]
```

---

## 🛠️ Technology Stack

### Frontend (Client Portal)
* **Core Framework:** React 19 & Vite 8 (Module-based Single Page Application).
* **Styling & Theme:** Tailwind CSS v4 featuring sleek glassmorphism, responsive grid systems, and custom theme tokens.
* **State Management:** Redux Toolkit & React-Redux for global UI states, active chats, user status, and generated code artifacts.
* **Authentication:** Firebase Client SDK (OAuth & Email/Password).
* **Code Editor:** Monaco Editor (`@monaco-editor/react`) for side-by-side code review and code-generation views.
* **Interactive Previews:** Sandboxed HTML `iframe` compiling HTML, CSS, and JS artifacts in real-time.
* **Animations:** Framer Motion for premium micro-animations, slide-in drawers, and tab transitions.
* **Rich Markdown Rendering:** React Markdown, React Syntax Highlighter, and Remark GFM for rendering structured response bubbles.

### Backend (Microservices Cluster)
* **API Gateway:** Node.js, Express, `express-http-proxy` (proxying), `helmet` (headers security), `cookie-parser` (session processing).
* **Auth Service:** Express, Mongoose, Firebase Admin SDK (token verification).
* **Chat Service:** Express, Mongoose (managing conversations, logs, and artifacts metadata).
* **Billing Service:** Express, Mongoose, `razorpay` SDK (payment integration).
* **Agent Service:** Express, Multer (file uploads), LangGraph (stateful graph orchestration), LangChain (LLM bindings & tool chains).
* **Shared Storage / Infrastructure:**
  * **Redis:** Core session caching layer (`ioredis`) for blazing-fast authentication lookups.
  * **MongoDB:** Unified operational database for users, payment receipts, messages, and chat rooms.
  * **AWS S3:** Storage bucket for generated files (PDFs, PPTX, Images) served via secure pre-signed URLs.
  * **Qdrant:** High-performance vector database used for embedding storage and semantic similarity search during PDF RAG execution.

---

## 🔄 Detailed Step-by-Step Workflows

### 1. Authentication & Session Establishment
1. **User Sign-In:** The user signs in via Google OAuth or Email on the React frontend using the Firebase Client SDK.
2. **ID Token Retrieval:** On successful login, Firebase returns an ID token (JWT) to the frontend.
3. **Login Request:** The frontend makes a POST request to `/api/auth/login` on the API Gateway, carrying the Firebase ID token in the payload.
4. **Token Verification:** The Gateway proxies this request directly to the **Auth Service**, which uses `firebase-admin` to decrypt and verify the token.
5. **User Registration/Lookup:** The Auth Service checks if the user exists in MongoDB. If not, it creates a new user document initialized with standard plan defaults (Starter/Pro credits).
6. **Session Creation:** The service generates a secure UUID `sessionId`. It stores the user session object (including user details, subscription status, and credit balance) in Redis under `session:${sessionId}` and `user-session:${userId}` (valid for 7 days).
7. **HttpOnly Cookie:** The Gateway sends the response back to the client, setting the `session` cookie with `httpOnly: true`, `secure: false` (in development), and `sameSite: "lax"`.

---

### 2. API Gateway Security & Request Propagation
For all protected routes (e.g. `/api/chat/*`, `/api/agent/*`, `/api/billing/*`):
1. **Cookie Processing:** The incoming request is intercepted by the Gateway's `protect` middleware, which extracts the `session` ID from the cookie.
2. **Cache Validation:** The Gateway queries Redis (`session:${sessionId}`). If the session exists, the cached user data is retrieved and appended to `req.user`. If it doesn't, it returns a `401 Unauthorized` response.
3. **Identity Injection:** When routing the request, the custom `proxyWithUser` utility intercepts the outbound proxy request options. It injects user details into the downstream request headers:
   * `x-user-id`: The MongoDB user ID.
   * `x-user-email`: The user's registered email.
   * `x-user-avatar`: The user's profile picture URL.
4. **Downstream Consumption:** Downstream microservices process requests statelessly, reading the injected headers directly instead of querying Redis or the database repeatedly.

---

### 3. Stateful AI Orchestration (LangGraph Flow)
When a user submits a query to `/api/agent/chat` (potentially with an uploaded file like an image or PDF):

```
       [User Request]
             │
             ▼
     ┌───────────────┐
     │  Router Node  │
     └───────┬───────┘
             │ (Inspect State & File Mimetype)
             ├───────────────────┬───────────────────┐
             │ [If Image File]   │ [If PDF File]     │ [If No File]
             ▼                   ▼                   ▼
      ┌─────────────┐     ┌─────────────┐     ┌─────────────┐
      │ Vision Agent│     │ PDF RAG Agt │     │ Router LLM  │
      └─────────────┘     └─────────────┘     └──────┬──────┘
                                                     │ (Classifies Prompt Intent)
                                       ┌─────────────┼─────────────┐
                                       │             │             │
                                       ▼             ▼             ▼
                                ┌─────────────┐┌─────────────┐┌─────────────┐
                                │ Coding Agent││  PPT Agent  ││ Search Agent│
                                └─────────────┘└─────────────┘└──────┬──────┘
                                                                     │
                                                                     ▼
                                                              ┌─────────────┐
                                                              │ Chat Agent  │
                                                              └─────────────┘
```

1. **History Tracking:** The agent controller saves the user's message to Redis memory using `addMessage` and syncs the log to the Chat Microservice via an internal API.
2. **StateGraph Launch:** The controller invokes the state graph (`graph.invoke`), initializing the graph state with `prompt`, `conversationId`, `userId`, explicit `agent` selection, and the uploaded `file` details.
3. **The Router Node:**
   * **Mimetype Analysis:** If a file is uploaded, the router checks its mimetype. If it starts with `image/*`, the system immediately overrides the classification and routes the flow to the `vision` agent. If it is `application/pdf`, the system routes it to `pdf_rag`.
   * **LLM Classification:** If no file is attached, a lightweight LLM (`router` model configuration) evaluates the text prompt. It classifies the intent into one of the specialized agents: `chat`, `search`, `coding`, `pdf`, `ppt`, or `image`.
4. **Agent Rate Limiting & Billing Deductions:**
   * Upon entering the target agent node, the system invokes `checkAgentLimit` to check if the user has exceeded limits.
   * Next, `deductCredits` is called to verify credit balance. Credits are deducted based on agent type:
     * `chat` queries: **1 Credit**
     * `search` queries: **5 Credits**
     * `coding`, `pdf`, `ppt`, `image` processes: **10 Credits**
   * If credits are sufficient, the database is decremented, the Redis session cache is refreshed, and execution continues.
5. **Specialized Agent Execution:**
   * **Chat Agent:** Reads conversation memory from Redis, appends the new prompt, and queries the LLM. If `searchResults` exist in the state, it synthesizes the final reply strictly based on the search context.
   * **Search Agent:** Uses the Tavily API to run web searches, saves raw results to `state.searchResults`, and forwards the state directly to the Chat Agent for final synthesis.
   * **Coding Agent:** Classifies request intent (e.g. `CODE_GENERATION`, `CODE_REVIEW`, etc.). If it's code generation, it outputs file structures in a strict format: `FILE: filename\n[code]`. The agent parses this string, packages the files into an array of objects inside `state.artifacts`, and marks the state. The frontend parses these artifacts, opening them in the Monaco Editor and rendering web projects inside a sandboxed `iframe`.
   * **Image Gen Agent:** Prompts the LLM to write an advanced image prompt, queries Pollinations AI, uploads the generated image buffer to AWS S3, and returns a pre-signed download URL inside a markdown image preview.
   * **PDF Agent:** Requests content from the LLM based on user prompt parameters, compiles a formatted document, uses `pdfkit` to compile layout fonts and graphics, uploads the document to S3, and returns a pre-signed download URL.
   * **PPT Agent:** Asks the LLM to structure a presentation layout across 8 slides in a structured format (`Title`, `Type: bullets/stats/conclusion`). It programmatically renders the slides using `pptxgenjs` (generating title covers, layout dividers, grid-styled stat panels, and bullet points), uploads the PPTX file to S3, and returns a pre-signed download URL.
   * **Vision Agent:** Reads the uploaded image buffer, parses it to Base64, executes a multi-modal query to the vision LLM, and unlinks the temporary file in a `finally` block.
   * **PDF RAG Agent:** Reads the temporary PDF, extracts text from the uploaded PDF using `pdf-parse`, splits text into chunks of 1000 characters (200 character overlap) using `RecursiveCharacterTextSplitter`, creates a temporary collection in Qdrant, indexes the embeddings, runs a similarity query, feeds the retrieved context into the LLM, and deletes the temporary collection and file in a `finally` block.
6. **Persistence:** The controller receives the output, writes the assistant reply to Redis memory and the database (via Chat Service), and returns the results to the client.

---

### 4. Billing, Checkout & Upgrades
1. **Initiate Order:** A user initiates an upgrade inside the frontend Billing drawer. The client calls `POST /api/billing/create-order` with the selected plan (Starter or Pro).
2. **Order Creation:** The **Billing Service** pulls the user identity, checks the plan price configuration, makes an API call to Razorpay to initialize an order (`razorpay.orders.create`), and creates a `Payment` record in MongoDB with a `created` status.
3. **Checkout Screen:** The Billing Service returns the Razorpay order ID and details. The frontend initializes the Razorpay Javascript SDK library (`window.Razorpay`) and triggers the secure checkout modal overlay.
4. **Signature Verification:** On payment completion, Razorpay returns verification parameters (`razorpay_order_id`, `razorpay_payment_id`, `razorpay_signature`). The frontend POSTs these to the Billing Service `/api/billing/verify-payment` endpoint.
5. **HMAC Signature Check:** The Billing Service calculates the expected signature using SHA256 HMAC encryption:
   ```js
   const generatedSignature = crypto
       .createHmac("sha256", process.env.RAZORPAY_KEY_SECRET)
       .update(`${razorpay_order_id}|${razorpay_payment_id}`)
       .digest("hex");
   ```
6. **Plan Upgrade Sync:** If verified, the payment status changes to `paid`. The Billing Service issues a PATCH request to the **Auth Service** internal route (`/internal/update-plan`). The Auth Service updates the user record in MongoDB, calculates the new plan expiration date, increments the user's credits, and updates the cached session inside Redis.

---

## 📂 Project Directory Structure

```
NexusAI/
├── backend/                              # Backend Services Directory
│   ├── gateway/                          # API Gateway
│   │   ├── controllers/                  # Gateway API controllers
│   │   │   └── user.controller.js        # Handles user information retrieval
│   │   ├── middlewares/                  # Gateway middlewares
│   │   │   └── auth.middleware.js        # Validates sessions against Redis cache
│   │   ├── utils/                        # Gateway helper utilities
│   │   │   └── proxyWithHeaders.js       # Appends user data headers on proxy forwarding
│   │   ├── index.js                      # Express App entry point for API Gateway
│   │   ├── Dockerfile                    # Containerization configuration
│   │   └── .env                          # Gateway configuration variables
│   │
│   ├── services/                         # DOWNSTREAM MICROSERVICES
│   │   ├── agent/                        # Stateful AI Agent Orchestration Service
│   │   │   ├── agents/                   # LLM Agent Definitions
│   │   │   │   ├── chat.agent.js         # Conversation agent (incorporates Tavily context)
│   │   │   │   ├── coding.agent.js       # Code parser and structured artifact generator
│   │   │   │   ├── imageGen.agent.js     # Image prompt constructor & Pollinations API handler
│   │   │   │   ├── pdf.agent.js          # Raw content generator & PDFKit document compiler
│   │   │   │   ├── pdfRag.agent.js       # Text extractor & Qdrant vector database RAG pipeline
│   │   │   │   ├── ppt.agent.js          # Slide creator using PPTXGenJS templates
│   │   │   │   ├── search.agent.js       # Web query search tool using Tavily API
│   │   │   │   └── vision.agent.js       # Multi-modal image analysis agent
│   │   │   ├── config/                   # Config parameters (multer, model rate-limits)
│   │   │   ├── controllers/              # Service route controller logic
│   │   │   ├── graph/                    # LangGraph orchestration state definitions
│   │   │   │   ├── router.node.js        # File routing check & LLM classification router
│   │   │   │   ├── state.js              # State Annotation definitions
│   │   │   │   └── supervisor.graph.js   # Compiled StateGraph workflow mapping
│   │   │   ├── utils/                    # Common utils (AWS S3 configs, vectors, model bindings)
│   │   │   └── index.js                  # Agent Service startup script
│   │   │
│   │   ├── auth/                         # Authentication & Session Management Service
│   │   │   ├── config/                   # Firebase admin credentials initialization
│   │   │   ├── controllers/              # Auth business logic (login, logout, plan adjustments)
│   │   │   ├── models/                   # Mongoose Database Models
│   │   │   │   └── user.model.js         # Schema detailing plans, credits, and identities
│   │   │   ├── routes/                   # Exposed Auth route configurations
│   │   │   └── index.js                  # Auth Service startup script
│   │   │
│   │   ├── billing/                      # Payments & Razorpay Integrations Service
│   │   │   ├── config/                   # Plans definitions & Razorpay client initialization
│   │   │   ├── controllers/              # Razorpay order creator & signature verifier
│   │   │   ├── models/                   # Mongoose Database Models
│   │   │   │   └── payment.model.js      # Schema tracking payments, statuses, and currencies
│   │   │   ├── routes/                   # Billing route configurations
│   │   │   └── index.js                  # Billing Service startup script
│   │   │
│   │   └── chat/                         # Chat History Manager Service
│   │       ├── controllers/              # Operations for chat logging and listing
│   │       ├── models/                   # Mongoose Database Models
│   │       │   ├── conversation.model.js # Schema for user conversation threads
│   │       │   └── message.model.js      # Schema logging message contents & artifacts
│   │       ├── routes/                   # Chat service route configurations
│   │       └── index.js                  # Chat Service startup script
│   │
│   ├── shared/                           # Shared Project Utilities
│   │   └── redis/                        # Global Redis Client Configuration
│   │       └── redis.js                  # Caching connection module
│   │
│   ├── package.json                      # Backend dependency manager manifest
│   └── docker-compose.yml                # Configuration file running Redis infrastructure
│
└── frontend/                             # Frontend React Client Project
    ├── public/                           # Static assets
    ├── src/                              # React Source Code
    │   ├── components/                   # Reusable UI layout elements
    │   │   ├── ArtifactPanel.jsx         # Code workspace viewer (Monaco Editor & iframe preview)
    │   │   ├── BillingDrawer.jsx         # Credit packages manager & Razorpay modal overlay
    │   │   ├── ChatArea.jsx              # Main chat wrapper panel
    │   │   ├── ChatInput.jsx             # Input bar with agent options & voice speech detection
    │   │   ├── MessageBubble.jsx         # Individual messages parser (Markdown, syntax code highlighted)
    │   │   ├── MessageList.jsx           # Conversation stream list
    │   │   ├── Navbar.jsx                # Top title banner
    │   │   └── Sidebar.jsx               # Navigation panel with chat lists and profiles
    │   ├── features/                     # Global state API configurations (Axios endpoints)
    │   ├── redux/                        # Redux Slices (Saves user, chats, active session states)
    │   ├── utils/                        # Shared client-side scripts
    │   ├── firebase.js                   # Firebase authentication initialization credentials
    │   ├── App.jsx                       # Routes router & layout manager
    │   └── main.jsx                      # App compiler and target mount root
    ├── tailwind.config.js                # Custom style adjustments
    ├── index.html                        # App wrapper document
    └── package.json                      # Node dependencies manifest
```

---

## 🗃️ Database Schema Schematics

### 1. User Schema (`auth` service)
```json
{
  "firebaseUid": { "type": "String", "required": true, "unique": true },
  "email": { "type": "String", "required": true, "unique": true },
  "name": { "type": "String" },
  "avatar": { "type": "String" },
  "provider": { "type": "String" },
  "plan": { "type": "String", "enum": ["starter", "pro", "free"], "default": "free" },
  "credits": { "type": "Number", "default": 100 },
  "totalCredits": { "type": "Number", "default": 100 },
  "planExpiresAt": { "type": "Date" }
}
```

### 2. Message Schema (`chat` service)
```json
{
  "conversationId": { "type": "Schema.Types.ObjectId", "ref": "Conversation", "required": true },
  "role": { "type": "String", "enum": ["user", "assistant"], "required": true },
  "content": { "type": "String", "required": true },
  "images": { "type": "Array" },
  "artifacts": [
    {
      "id": { "type": "String" },
      "type": { "type": "String" },
      "title": { "type": "String" },
      "files": [
        {
          "name": { "type": "String" },
          "content": { "type": "String" }
        }
      ]
    }
  ]
}
```

### 3. Payment Schema (`billing` service)
```json
{
  "userId": { "type": "String", "required": true },
  "orderId": { "type": "String", "required": true },
  "paymentId": { "type": "String" },
  "amount": { "type": "Number", "required": true },
  "credits": { "type": "Number", "required": true },
  "plan": { "type": "String", "required": true },
  "currency": { "type": "String", "default": "INR" },
  "status": { "type": "String", "enum": ["created", "paid", "failed"], "default": "created" }
}
```

---

## ⚙️ Configuration Setup

Configure `.env` files in each service directory.

### 1. API Gateway (`backend/gateway/.env`)
```env
PORT=8000
REDIS_URL="redis://localhost:6379"
AUTH_SERVICE="http://localhost:8001"
CHAT_SERVICE="http://localhost:8002"
AGENT_SERVICE="http://localhost:8003"
BILLING_SERVICE="http://localhost:8004"
```

### 2. Auth Service (`backend/services/auth/.env`)
```env
PORT=8001
MONGODB_URL="your_mongodb_connection_string"
FRONTEND_URL="http://localhost:5173"
```
*Note: Place your Firebase service account configuration JSON file at `backend/services/auth/serviceAccount.json`.*

### 3. Chat Service (`backend/services/chat/.env`)
```env
PORT=8002
MONGODB_URL="your_mongodb_connection_string"
```

### 4. Agent Service (`backend/services/agent/.env`)
```env
PORT=8003
MONGODB_URL="your_mongodb_connection_string"
GOOGLE_API_KEY="your_google_gemini_api_key"
GROQ_API_KEY="your_groq_api_key"
OPENROUTER_API_KEY="your_openrouter_api_key"
TAVILY_API_KEY="your_tavily_search_api_key"
CHAT_SERVICE="http://localhost:8002"
AUTH_SERVICE="http://localhost:8001"
GATEWAY_URL="http://localhost:8000"
AWS_ACCESS_KEY_ID="your_aws_access_key"
AWS_SECRET_ACCESS_KEY="your_aws_secret_key"
AWS_REGION="ap-south-1"
AWS_BUCKET_NAME="your_s3_bucket_name"
QDRANT_URL="your_qdrant_db_url"
QDRANT_API_KEY="your_qdrant_db_api_key"
```

### 5. Billing Service (`backend/services/billing/.env`)
```env
PORT=8004
MONGODB_URL="your_mongodb_connection_string"
AUTH_SERVICE="http://localhost:8001"
RAZORPAY_KEY_ID="your_razorpay_key_id"
RAZORPAY_KEY_SECRET="your_razorpay_key_secret"
```

### 6. Frontend (`frontend/.env`)
```env
VITE_FIREBASE_API_KEY="your_firebase_api_key"
VITE_SERVER_URL="http://localhost:8000"
VITE_RAZORPAY_KEY="your_razorpay_key_id"
```

---

## 🚀 Getting Started

### Prerequisites
1. **Node.js:** Ensure Node.js (v18 or higher) is installed.
2. **MongoDB:** A running MongoDB instance (local or Atlas cluster).
3. **Docker:** Required to launch Redis using `docker-compose`.
4. **Firebase Project:** A project with Firebase Auth enabled (support for Google Sign-In and Email/Password). Generate a new private key under Service Accounts settings and save it as `serviceAccount.json` inside the `backend/services/auth/` directory.

---

### Step 1: Start Redis Infrastructure
From the backend directory, run:
```bash
cd backend
docker-compose up -d
```
Verify that the Redis service is active and listening on port `6379`.

---

### Step 2: Install Backend Dependencies & Start Services
Open separate terminals to launch each microservice:

#### Launch API Gateway
```bash
cd backend/gateway
npm install
npm start
```

#### Launch Auth Service
```bash
cd backend/services/auth
npm install
npm run dev
```

#### Launch Chat Service
```bash
cd backend/services/chat
npm install
npm run dev
```

#### Launch Agent Service
```bash
cd backend/services/agent
npm install
npm run dev
```

#### Launch Billing Service
```bash
cd backend/services/billing
npm install
npm run dev
```

---

### Step 3: Install Frontend Dependencies & Start React Client
In a new terminal window:
```bash
cd frontend
npm install
npm run dev
```
Open `http://localhost:5173` in your web browser to start using the workspace.
