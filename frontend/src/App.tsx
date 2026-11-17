import { Outlet } from "react-router";

function App() {
  return (
    <div id="App" className="grid grid-cols-6">
      <div className="bg-blue-600 h-screen col-span-1">eai</div>
      <div className="bg-amber-800 h-screen col-span-4">
        <Outlet />
      </div>

      <div className="bg-blue-600 h-screen col-span-1">eai</div>
    </div>
  );
}

export default App;
