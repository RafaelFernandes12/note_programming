import React from 'react'
import {createRoot} from 'react-dom/client'
import {HashRouter, Route, Routes} from 'react-router'
import './style.css'
import App from './App'
import Home from './pages/Home'
import Note from './pages/Note'

const container = document.getElementById('root')

const root = createRoot(container!)

root.render(
    <React.StrictMode>
        <HashRouter>
            <Routes>
                <Route element={<App/>}>
                    <Route index element={<Home/>}/>
                    <Route path="note/:id" element={<Note/>}/>
                </Route>
            </Routes>
        </HashRouter>
    </React.StrictMode>
)
