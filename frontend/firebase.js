// Import the functions you need from the SDKs you need
import { initializeApp } from "firebase/app";
import { getAuth, GithubAuthProvider, GoogleAuthProvider } from "firebase/auth";
// TODO: Add SDKs for Firebase products that you want to use
// https://firebase.google.com/docs/web/setup#available-libraries

// Your web app's Firebase configuration
const firebaseConfig = {
  apiKey:import.meta.env.VITE_FIREBASE_API_KEY ,
  
  authDomain: "nexusai-3ea7c.firebaseapp.com",
  projectId: "nexusai-3ea7c",
  storageBucket: "nexusai-3ea7c.firebasestorage.app",
  messagingSenderId: "741933446360",
  appId: "1:741933446360:web:e57ee00d4c0a2d3ed513ad"
};

// Initialize Firebase
const app = initializeApp(firebaseConfig);

export const auth=getAuth(app)
export const googleProvider =
  new GoogleAuthProvider();

export const githubProvider =
  new GithubAuthProvider();