import { NavLink, Outlet } from 'react-router';
import { useCart } from '../state/cart';
import { CustomerBox } from './CustomerBox';

export function Layout() {
  const { totalQuantity } = useCart();
  return (
    <>
      <header className="site-header">
        <div className="container header-inner">
          <NavLink to="/" className="brand">
            Fena Shop
          </NavLink>
          <nav aria-label="Main">
            <NavLink to="/" end>
              Shop
            </NavLink>
            <NavLink to="/cart">
              Cart{totalQuantity > 0 && <span className="pill" aria-label={`${totalQuantity} items`}>{totalQuantity}</span>}
            </NavLink>
            <NavLink to="/orders">Orders</NavLink>
          </nav>
          <CustomerBox />
        </div>
      </header>
      <main className="container page">
        <Outlet />
      </main>
    </>
  );
}
