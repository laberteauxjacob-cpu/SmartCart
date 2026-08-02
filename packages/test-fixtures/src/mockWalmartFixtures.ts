import type { ProductCandidate } from "@smartcart/contracts";

export const sampleAcceptanceRequest =
  "Build a Walmart cart for two adults for four days under $100. Include smash burgers, chicken quesadillas, chicken with rice and broccoli, breakfasts, and snacks. We already have ketchup and rice. No spaghetti.";

export const walmartSearchFixtureHtml = `
<!doctype html>
<html>
  <body>
    <main>
      <article data-smartcart-product data-item-id="1001" data-brand="Great Value" data-size="2 lb">
        <a href="/ip/Great-Value-80-20-Ground-Beef-2-lb/1001">
          <span data-automation-id="product-title">Great Value 80/20 Ground Beef, 2 lb</span>
        </a>
        <span data-automation-id="product-price">$8.94</span>
        <span data-testid="unit-price">$4.47/lb</span>
        <span class="fulfillment">Pickup today</span>
        <span aria-label="4.6 out of 5 stars, 311 reviews"></span>
        <button>Add</button>
      </article>
      <article data-smartcart-product data-item-id="1002" data-brand="Premium" data-size="3 lb">
        <a href="/ip/Premium-Ground-Beef-3-lb/1002">
          <span data-automation-id="product-title">Premium 80/20 Ground Beef, 3 lb</span>
        </a>
        <span data-automation-id="product-price">$14.88</span>
        <span data-testid="unit-price">$4.96/lb</span>
        <span class="fulfillment">Pickup today</span>
        <span>Sponsored</span>
        <button>Add</button>
      </article>
    </main>
  </body>
</html>`;

export const walmartSelectedPickupHomeFixtureHtml = `
<!doctype html>
<html>
  <body>
    <header role="banner">
      <button aria-label="Pickup tomorrow 7am-8am Phoenix N Metro Parkway W Supercenter">
        <span>Pickup tomorrow</span>
        <span>7am-8am</span>
        <span>Phoenix N Metro Parkway W Supercenter</span>
      </button>
      <form action="/search">
        <input type="search" aria-label="Search Walmart" name="q" />
        <button type="submit" aria-label="Search">Search</button>
      </form>
    </header>
    <main>Walmart home</main>
  </body>
</html>`;

export const walmartHydratingHomeShellFixtureHtml = `
<!doctype html>
<html>
  <body>
    <header role="banner">
      <form action="/search">
        <input type="search" aria-label="Search Walmart" name="q" />
        <button type="submit" aria-label="Search">Search</button>
      </form>
    </header>
    <main>Walmart home before header hydration</main>
  </body>
</html>`;

export const walmartPickupHeaderFragmentHtml = `
<button aria-label="Pickup tomorrow 7am-8am Phoenix N Metro Parkway W Supercenter">
  <span>Pickup tomorrow</span>
  <span>7am-8am</span>
  <span>Phoenix N Metro Parkway W Supercenter</span>
</button>`;

export const walmartGenericInStoreHomeFixtureHtml = `
<!doctype html>
<html>
  <body>
    <header role="banner">
      <button aria-label="In-store">In-store</button>
    </header>
    <main>Walmart home</main>
  </body>
</html>`;

export const walmartBreadSearchResultsFixtureHtml = `
<!doctype html>
<html>
  <body>
    <header role="banner">
      <button aria-label="Pickup tomorrow 7am-8am Phoenix N Metro Parkway W Supercenter">
        <span>Pickup tomorrow</span>
        <span>Phoenix N Metro Parkway W Supercenter</span>
      </button>
    </header>
    <main>
      <article data-smartcart-product data-item-id="1111" data-brand="Great Value" data-size="20 oz">
        <a href="/ip/Great-Value-White-Sandwich-Bread-20-oz/1111">
          <span data-automation-id="product-title">Great Value White Sandwich Bread, 20 oz</span>
        </a>
        <span data-automation-id="product-price">$1.42</span>
        <span data-testid="unit-price">7.1 cents/oz</span>
        <span class="fulfillment">Pickup tomorrow</span>
        <button>Add</button>
      </article>
      <article data-smartcart-product data-item-id="1112" data-brand="Wonder" data-size="20 oz">
        <a href="/ip/Wonder-Classic-White-Bread-20-oz/1112">
          <span data-automation-id="product-title">Wonder Classic White Bread, 20 oz</span>
        </a>
        <span data-automation-id="product-price">$3.12</span>
        <span class="fulfillment">Pickup tomorrow</span>
        <button>Add</button>
      </article>
    </main>
  </body>
</html>`;

export const walmartSearchOldHomeDomFixtureHtml = walmartSelectedPickupHomeFixtureHtml;

export const walmartRedirectedHomeFixtureHtml = walmartSelectedPickupHomeFixtureHtml;

export const walmartNoResultsFixtureHtml = `
<!doctype html>
<html>
  <body>
    <header role="banner">
      <button aria-label="Pickup tomorrow 7am-8am Phoenix N Metro Parkway W Supercenter">
        <span>Pickup tomorrow</span>
        <span>Phoenix N Metro Parkway W Supercenter</span>
      </button>
    </header>
    <main>
      <h1>No results found</h1>
      <p>Try checking your spelling or use more general terms.</p>
    </main>
  </body>
</html>`;

export const walmartDesktopBreadSearchFixtureHtml = `
<!doctype html>
<html>
  <body>
    <main data-testid="search-results">
      <section data-testid="sponsored-carousel" aria-label="Sponsored bread choices">
        <div data-testid="item-card" data-item-id="8101">
          <span>Sponsored</span>
          <a href="/ip/Sola-Non-GMO-Gluten-Free-Bread-14-oz/8101?athbdg=L1600">
            <img alt="Sola Non GMO Gluten Free Bread, 14 oz" />
          </a>
          <a href="/ip/Sola-Non-GMO-Gluten-Free-Bread-14-oz/8101?adsRedirect=true">
            <span data-automation-id="product-title">Sola Non GMO Gluten Free Bread, 14 oz</span>
          </a>
          <div data-automation-id="product-price" aria-label="current price $6.47">
            <span>$</span><span>6</span><span>47</span>
          </div>
          <span>Pickup today</span>
          <button class="blue">Add</button>
        </div>
        <div data-testid="item-card" data-item-id="8102">
          <span>Sponsored</span>
          <a href="/ip/Sola-Sweet-Oat-Bread-14-oz/8102">
            <span data-automation-id="product-title">Sola Sweet Oat Bread, 14 oz</span>
          </a>
          <div data-automation-id="product-price">$6.98</div>
          <button class="blue">Add</button>
        </div>
      </section>

      <section data-testid="desktop-grid">
        <article data-testid="item-card" data-item-id="8201" data-brand="Sara Lee" data-size="24 oz">
          <a class="image-link" href="/ip/Sara-Lee-Texas-Toast-Bread-24-oz/8201?athbdg=L1300">
            <img alt="Sara Lee Texas Toast Bread, 24 oz" />
          </a>
          <a class="title-link" href="/ip/Sara-Lee-Texas-Toast-Bread-24-oz/8201?from=/search">
            <span data-automation-id="product-title">Sara Lee Texas Toast Bread, 24 oz</span>
          </a>
          <div class="rating" aria-label="4.6 out of 5 stars, 612 reviews"></div>
          <div data-testid="price-wrap" aria-label="current price $4.17">
            <span>$</span><span>4</span><span>17</span>
          </div>
          <span data-testid="unit-price">$0.17/oz</span>
          <span class="fulfillment">Pickup today</span>
          <button class="blue">Add</button>
        </article>

        <article data-testid="item-card" data-item-id="8301">
          <a class="image-link" href="/ip/Canyon-Bakehouse-Mountain-White-Gluten-Free-Bread-18-oz/8301">
            <img alt="Canyon Bakehouse Mountain White Gluten Free Bread, 18 oz" />
          </a>
          <a class="title-link" href="/ip/Canyon-Bakehouse-Mountain-White-Gluten-Free-Bread-18-oz/8301?selected=true">
            <span data-automation-id="product-title">Canyon Bakehouse Mountain White Gluten Free Bread, 18 oz</span>
          </a>
          <div data-testid="price-wrap">
            <span>$</span><span>6</span><span>47</span>
          </div>
          <span>18 oz package</span>
          <button class="blue">Add</button>
        </article>

        <article data-testid="item-card" data-item-id="8401">
          <a href="/ip/Great-Value-White-Sandwich-Bread-20-oz/8401">
            <span data-automation-id="product-title">Great Value White Sandwich Bread, 20 oz</span>
          </a>
          <div aria-label="current price $1.42">
            <span>Now</span>
            <span>$1.42</span>
          </div>
          <button class="blue">Add</button>
        </article>

        <article data-testid="item-card" style="min-height: 200px">
          <div class="skeleton">Loading more results</div>
        </article>
      </section>
    </main>
  </body>
</html>`;

export const walmartDesktopCrossContaminationFixtureHtml = `
<!doctype html>
<html>
  <body>
    <main>
      <section data-testid="broad-row">
        <article data-testid="item-card" data-item-id="8201">
          <a href="/ip/Sara-Lee-Texas-Toast-Bread-24-oz/8201">
            <span data-automation-id="product-title">Sara Lee Texas Toast Bread, 24 oz</span>
          </a>
          <div aria-label="current price $4.17"></div>
          <span>4.6 out of 5 stars, 612 reviews</span>
          <span>24 oz</span>
        </article>
        <article data-testid="item-card" data-item-id="8301">
          <a href="/ip/Canyon-Bakehouse-Mountain-White-Gluten-Free-Bread-18-oz/8301">
            <span data-automation-id="product-title">Canyon Bakehouse Mountain White Gluten Free Bread, 18 oz</span>
          </a>
          <div aria-label="current price $6.47"></div>
          <span>18 oz</span>
        </article>
      </section>
    </main>
  </body>
</html>`;

export const walmartPhoenixSearchStoreFixtureHtml = `
<!doctype html>
<html>
  <body>
    <header role="banner">
      <button aria-label="Pickup today Phoenix N Metro Parkway W Supercenter store #2512">
        <span>Pickup</span>
        <span>Phoenix N Metro Parkway W Supercenter</span>
      </button>
    </header>
    <main>
      <h1>Search results</h1>
    </main>
  </body>
</html>`;

export const walmartPhoenixProductFulfillmentStoreFixtureHtml = `
<!doctype html>
<html>
  <body>
    <header role="banner">
      <button aria-label="Pickup today">Pickup</button>
    </header>
    <main>
      <h1 data-testid="product-title">Great Value White Sandwich Bread, 20 oz</h1>
      <div data-testid="product-size">20 oz</div>
      <div data-testid="price-wrap">$1.62</div>
      <section data-testid="product-fulfillment-module">
        <button aria-label="Pickup available at Phoenix N Metro Parkway W Supercenter store #2512">
          <span>Pickup</span>
          <span>Phoenix N Metro Parkway W Supercenter</span>
        </button>
      </section>
      <section data-smartcart-main-purchase>
        <button id="main-add" aria-label="Add to cart">Add</button>
      </section>
    </main>
  </body>
</html>`;

export const walmartPhoenixCartFulfillmentStoreFixtureHtml = `
<!doctype html>
<html>
  <body>
    <header role="banner">
      <button aria-label="Pickup">
        Pickup
      </button>
    </header>
    <main>
      <section data-testid="cart-fulfillment-controls">
        <button role="tab" aria-selected="true" aria-label="Pickup at Phoenix N Metro Parkway W Supercenter store #2512">
          <span>Pickup</span>
          <span>Phoenix N Metro Parkway W Supercenter</span>
        </button>
      </section>
      <div data-testid="cart-item-count">0 items</div>
      <div data-testid="cart-subtotal">$0.00</div>
    </main>
  </body>
</html>`;

export const walmartPhoenixTruncatedHeaderFixtureHtml = `
<!doctype html>
<html>
  <body>
    <header role="banner">
      <button aria-label="Pickup today Phoenix N Metro Parkw...">
        <span>Pickup</span>
        <span>Phoenix N Metro Parkw...</span>
      </button>
    </header>
  </body>
</html>`;

export const walmartPhoenixFullHeaderFixtureHtml = walmartPhoenixSearchStoreFixtureHtml;

export const walmartDifferentStoreFixtureHtml = `
<!doctype html>
<html>
  <body>
    <header role="banner">
      <button aria-label="Pickup today Mesa Riverview Supercenter store #3799">
        <span>Pickup</span>
        <span>Mesa Riverview Supercenter</span>
      </button>
    </header>
  </body>
</html>`;

export const walmartPhoenixDeliveryStoreFixtureHtml = `
<!doctype html>
<html>
  <body>
    <header role="banner">
      <button aria-label="Delivery from Phoenix N Metro Parkway W Supercenter store #2512">
        <span>Delivery</span>
        <span>Phoenix N Metro Parkway W Supercenter</span>
      </button>
    </header>
  </body>
</html>`;

export const walmartHydratingStoreShellFixtureHtml = `
<!doctype html>
<html>
  <body>
    <header role="banner">
      <form action="/search">
        <input type="search" aria-label="Search Walmart" name="q" />
      </form>
    </header>
    <main>Store context loading</main>
  </body>
</html>`;

export const walmartStoreUnavailableFixtureHtml = `
<!doctype html>
<html>
  <body>
    <header role="banner">
      <button aria-label="Pickup">Pickup</button>
    </header>
    <main>Walmart page without a visible selected store label</main>
  </body>
</html>`;

export const walmartProductPageFixtureHtml = `
<!doctype html>
<html>
  <body>
    <h1 data-testid="product-title">Great Value 80/20 Ground Beef, 2 lb</h1>
    <div data-testid="price-wrap">$8.94</div>
    <button aria-label="Add to cart">Add</button>
  </body>
</html>`;

export const walmartOutOfStockFixtureHtml = `
<!doctype html>
<html>
  <body>
    <h1 data-testid="product-title">Unavailable Chicken Breast</h1>
    <div data-testid="price-wrap">$11.42</div>
    <p>Currently unavailable</p>
    <button disabled>Out of stock</button>
  </body>
</html>`;

export const walmartCartFixtureHtml = `
<!doctype html>
<html>
  <body>
    <section data-smartcart-cart-line data-item-id="1001" data-quantity="1" data-unit-price="8.94">
      <a href="/ip/Great-Value-80-20-Ground-Beef-2-lb/1001" data-testid="cart-item-title">Great Value 80/20 Ground Beef, 2 lb</a>
      <span data-testid="line-total">$8.94</span>
    </section>
    <section data-smartcart-cart-line data-item-id="2001" data-quantity="2" data-unit-price="2.78">
      <a href="/ip/Great-Value-Hamburger-Buns-8-Count/2001" data-testid="cart-item-title">Great Value Hamburger Buns, 8 Count</a>
      <span data-testid="line-total">$5.56</span>
    </section>
    <div data-testid="cart-subtotal">Subtotal $14.50</div>
    <div data-testid="cart-item-count">3 items</div>
  </body>
</html>`;

export const walmartLiveBreadCartFixtureHtml = `
<!doctype html>
<html>
  <body>
    <header role="banner">
      <button aria-label="Pickup">Pickup</button>
    </header>
    <main>
      <section data-testid="cart-fulfillment-controls" role="tablist">
        <button
          role="tab"
          aria-selected="true"
          data-testid="fulfillment-pickup-tab"
          aria-label="Pickup at Phoenix N Metro Parkway W Supercenter store #2512"
        >
          <span>Pickup</span>
          <span>Phoenix N Metro Parkway W Supercenter</span>
        </button>
        <button
          role="tab"
          aria-selected="false"
          data-testid="fulfillment-delivery-tab"
          aria-label="Delivery"
        >
          Delivery
        </button>
      </section>
      <section data-testid="cart-item">
        <a href="/ip/Great-Value-White-Sandwich-Bread-20-oz/10315752">
          <span data-testid="cart-item-title">10K+ bought since yesterday Great Value White Sandwich Bread, 20 oz</span>
        </a>
        <div data-testid="item-price" aria-label="Price $1.62">$1.62</div>
        <div data-testid="quantity-stepper" aria-label="Quantity controls">
          <button aria-label="Decrease quantity">-</button>
          <span aria-label="Current quantity 1">1</span>
          <button aria-label="Increase quantity">+</button>
        </div>
        <button aria-label="Remove Great Value White Sandwich Bread, 20 oz">Remove</button>
        <button aria-label="Save for later Great Value White Sandwich Bread, 20 oz">Save for later</button>
      </section>
      <section data-testid="wplus-promotion">
        <h2>Become a member to get free same-day delivery</h2>
        <p>Walmart+ members can save on delivery offers.</p>
      </section>
      <section data-testid="recommendation-carousel" aria-label="Don't forget your usuals">
        <article>
          <a href="/ip/Great-Value-Tortilla-Chips-13-oz/9101">
            <span>Great Value Tortilla Chips, 13 oz</span>
          </a>
          <span data-testid="item-price">$2.24</span>
          <button>Add</button>
        </article>
      </section>
      <aside data-testid="cart-summary">
        <div data-testid="cart-subtotal">Subtotal $1.62</div>
        <div>Below order minimum pickup fee $6.99</div>
        <div>Estimated total $8.61</div>
      </aside>
      <div data-testid="cart-item-count">1 item</div>
    </main>
  </body>
</html>`;

export const walmartLiveBreadCartStoreUnavailableFixtureHtml = `
<!doctype html>
<html>
  <body>
    <header role="banner">
      <button aria-label="Pickup">Pickup</button>
    </header>
    <main>
      <section data-testid="cart-item">
        <a href="/ip/Great-Value-White-Sandwich-Bread-20-oz/10315752">
          <span data-testid="cart-item-title">Great Value White Sandwich Bread, 20 oz</span>
        </a>
        <div data-testid="item-price">$1.62</div>
        <div data-testid="quantity-stepper" aria-label="Current quantity 1">1</div>
        <button>Remove</button>
        <button>Save for later</button>
      </section>
      <section data-testid="wplus-promotion">
        Become a member to get free same-day delivery
      </section>
      <div data-testid="cart-item-count">1 item</div>
    </main>
  </body>
</html>`;

export const walmartLiveBreadCartDifferentStoreFixtureHtml = `
<!doctype html>
<html>
  <body>
    <main>
      <section data-testid="cart-fulfillment-controls" role="tablist">
        <button
          role="tab"
          aria-selected="true"
          data-testid="fulfillment-pickup-tab"
          aria-label="Pickup at Mesa Riverview Supercenter store #3799"
        >
          <span>Pickup</span>
          <span>Mesa Riverview Supercenter</span>
        </button>
      </section>
    </main>
  </body>
</html>`;

export const walmartLiveBreadCartDeliverySelectedFixtureHtml = `
<!doctype html>
<html>
  <body>
    <main>
      <section data-testid="cart-fulfillment-controls" role="tablist">
        <button role="tab" aria-selected="false" data-testid="fulfillment-pickup-tab" aria-label="Pickup">
          Pickup
        </button>
        <button
          role="tab"
          aria-selected="true"
          data-testid="fulfillment-delivery-tab"
          aria-label="Delivery from Phoenix N Metro Parkway W Supercenter store #2512"
        >
          <span>Delivery</span>
          <span>Phoenix N Metro Parkway W Supercenter</span>
        </button>
      </section>
    </main>
  </body>
</html>`;

export const walmartLiveBreadEggsSplitIdentityCartFixtureHtml = `
<!doctype html>
<html>
  <body>
    <main>
      <h1>Cart (2 items)</h1>
      <section data-testid="active-cart-items" aria-label="Cart items">
        <article data-testid="active-cart-line" aria-label="Cart line one">
          <div data-testid="cart-product-identity-branch">
            <a
              data-testid="cart-image-link"
              href="/ip/seort/10315752?from=/cart"
              aria-label="Great Value White Sandwich Bread, 20 oz, 8.1¢/oz, 1 in cart"
            ></a>
            <div hidden>
              <a href="/ip/Great-Value-White-Sandwich-Bread-20-oz/10315752?athbdg=L1200">
                <img alt="Great Value White Sandwich Bread, 20 oz" />
              </a>
            </div>
          </div>
          <div data-testid="cart-actions-branch">
            <a role="button" href="#remove-bread" aria-label="Remove Great Value White Sandwich Bread, 20 oz">
              Remove
            </a>
            <a role="button" href="#save-bread" aria-label="Save for later Great Value White Sandwich Bread, 20 oz">
              Save for later
            </a>
          </div>
          <div data-testid="quantity-stepper" aria-label="Quantity controls">
            <button aria-label="Remove one Great Value White Sandwich Bread, 20 oz">-</button>
            <span aria-label="Quantity 1">1</span>
            <button aria-label="Add one Great Value White Sandwich Bread, 20 oz">+</button>
          </div>
        </article>

        <article data-testid="active-cart-line" aria-label="Cart line two">
          <div data-testid="cart-product-identity-branch">
            <a
              data-testid="cart-image-link"
              href="/ip/seort/103020312?from=/cart"
              aria-label="Great Value White Large Eggs, 12 Count, 25.7¢/ea, 1 in cart"
            ></a>
            <div hidden>
              <a href="/ip/Great-Value-White-Large-Eggs-12-Count/103020312?athbdg=L1200">
                <img alt="Great Value White Large Eggs, 12 Count" />
              </a>
            </div>
          </div>
          <div data-testid="cart-actions-branch">
            <a role="button" href="#remove-eggs" aria-label="Remove Great Value White Large Eggs, 12 Count">
              Remove
            </a>
            <a role="button" href="#save-eggs" aria-label="Save for later Great Value White Large Eggs, 12 Count">
              Save for later
            </a>
          </div>
          <div data-testid="quantity-stepper" aria-label="Quantity controls">
            <button aria-label="Remove one Great Value White Large Eggs, 12 Count">-</button>
            <span aria-label="Quantity 1">1</span>
            <button aria-label="Add one Great Value White Large Eggs, 12 Count">+</button>
          </div>
        </article>
      </section>

      <section data-testid="recommendation-carousel" aria-label="Don't forget your usuals">
        <h2>Don't forget your usuals</h2>
        <article data-testid="item-card">
          <a href="/ip/Great-Value-Tortilla-Chips-13-oz/9101">
            <span>Great Value Tortilla Chips, 13 oz</span>
          </a>
          <div data-testid="item-price">$2.24</div>
          <button aria-label="Add Great Value Tortilla Chips, 13 oz">Add</button>
        </article>
      </section>

      <section data-testid="sfl-grid" aria-label="Saved for later">
        <h2>Saved for later</h2>
        <div data-testid="sfl-line-items">
          <article data-testid="saved-item-card">
            <a href="/ip/Jif-Natural-Creamy-Peanut-Butter-Spread-16-oz/10291062">
              <span>Jif Natural Creamy Peanut Butter Spread, 16 oz</span>
            </a>
            <button aria-label="Remove Jif Natural Creamy Peanut Butter Spread, 16 oz">Remove</button>
          </article>
        </div>
      </section>

      <div data-testid="cart-item-count">Cart (2 items)</div>
    </main>
  </body>
</html>`;

export const walmartLiveOnionCartFixtureHtml = `
<!doctype html>
<html>
  <body>
    <header role="banner">
      <button aria-label="Pickup">Pickup</button>
    </header>
    <main>
      <section data-testid="cart-fulfillment-controls" role="tablist" aria-label="Pickup and delivery options heading">
        <h2>Pickup and delivery options</h2>
        <button
          role="tab"
          aria-selected="true"
          data-testid="fulfillment-pickup-tab"
          aria-label="Pickup and delivery options heading Pickup selected"
        >
          Pickup
        </button>
        <button
          role="tab"
          aria-selected="false"
          data-testid="fulfillment-delivery-tab"
          aria-label="Delivery"
        >
          Delivery
        </button>
        <p>Your pickup reservation expired.</p>
      </section>

      <section data-testid="cart-item-row" aria-label="Fresh Yellow Onions, 3 lb Bag cart item">
        <div class="image-column">
          <a href="/ip/seort/10447842?athbdg=L1200">
            <img alt="Fresh Yellow Onions, 3 lb Bag" />
          </a>
        </div>
        <div class="item-details">
          <a href="/ip/seort/10447842?from=/cart" data-testid="cart-item-title">
            <span>Fresh Yellow Onions, 3 lb Bag</span>
          </a>
          <a href="/ip/Fresh-Yellow-Onions-3-lb-Bag/10447842?selected=true" class="secondary-product-link">
            View details
          </a>
          <div data-testid="cart-item-price" aria-label="current price $3.44">
            <span class="price-characteristic">$3</span><span class="price-mantissa">44</span>
          </div>
          <span data-testid="unit-price">7.2 cents/oz</span>
          <div data-testid="quantity-stepper" aria-label="Quantity controls">
            <button aria-label="Remove one Fresh Yellow Onions, 3 lb Bag">-</button>
            <span data-testid="quantity-value" aria-label="Quantity 1">1</span>
            <button aria-label="Add one Fresh Yellow Onions, 3 lb Bag">+</button>
          </div>
          <button aria-label="Remove Fresh Yellow Onions, 3 lb Bag">Remove</button>
          <button aria-label="Save for later Fresh Yellow Onions, 3 lb Bag">Save for later</button>
        </div>
      </section>

      <section data-testid="wplus-promotion">
        <h2>Walmart+</h2>
        <p>Try Walmart+ and save on delivery fees.</p>
      </section>

      <section data-testid="usuals-carousel" aria-label="Don't forget your usuals">
        <h2>Don't forget your usuals</h2>
        <article data-testid="item-card">
          <a href="/ip/Pokemon-TCG-Lumiose-City-Mini-Tin-Display-10-Mini-Tins/19994265476">
            <span>Pokemon TCG: Lumiose City Mini Tin Display (10 Mini Tins)</span>
          </a>
          <div data-testid="item-price" aria-label="current price $259.40">$259.40</div>
          <button aria-label="Add Pokemon TCG: Lumiose City Mini Tin Display">Add</button>
        </article>
      </section>

      <section data-testid="more-to-consider" aria-label="More to consider">
        <article data-testid="item-card">
          <a href="/ip/Great-Value-Tortilla-Chips-13-oz/9101">
            <span>Great Value Tortilla Chips, 13 oz</span>
          </a>
          <div data-testid="item-price">$2.24</div>
          <button>Add</button>
        </article>
      </section>

      <aside data-testid="cart-summary">
        <div data-testid="cart-subtotal">
          <span>Subtotal</span>
          <span>(1 item)</span>
          <span>$3.44</span>
        </div>
        <div>Pickup below-$35-order minimum fee $6.99</div>
        <div data-testid="estimated-total">Estimated total $10.43</div>
      </aside>
    </main>
  </body>
</html>`;

export const walmartLiveOnionCartRemoveOnlyFixtureHtml = `
<!doctype html>
<html>
  <body>
    <main>
      <section data-testid="cart-item-row">
        <a href="/ip/seort/10447842">
          <span data-testid="cart-item-title">Fresh Yellow Onions, 3 lb Bag</span>
        </a>
        <div data-testid="cart-item-price" aria-label="current price $3.44"></div>
        <div data-testid="quantity-stepper">
          <button aria-label="Decrease quantity">-</button>
          <span>1</span>
          <button aria-label="Increase quantity">+</button>
        </div>
        <button>Remove</button>
      </section>
      <aside data-testid="cart-summary">
        <div data-testid="cart-subtotal">Subtotal (1 item) $3.44</div>
      </aside>
    </main>
  </body>
</html>`;

export const walmartLiveOnionSiblingBranchCartFixtureHtml = `
<!doctype html>
<html>
  <body>
    <main>
      <h1>Cart (1 item)</h1>
      <section data-testid="active-cart-items" aria-label="Cart items">
        <article data-testid="cart-card" aria-label="Fresh Yellow Onions, 3 lb Bag">
          <div data-testid="cart-product-identity-branch">
            <a href="/ip/seort/10447842?athbdg=L1200">
              <img alt="Fresh Yellow Onions, 3 lb Bag" />
            </a>
            <a href="/ip/Fresh-Yellow-Onions-3-lb-Bag/10447842" data-testid="cart-item-title">
              <span>Fresh Yellow Onions, 3 lb Bag</span>
            </a>
          </div>
          <div data-testid="cart-price-branch">
            <div aria-label="current price $3.44">
              <span class="price-characteristic">$3</span>
              <span class="price-mantissa">44</span>
            </div>
            <span data-testid="unit-price">7.2 cents/oz</span>
          </div>
          <div data-testid="cart-actions-branch">
            <a role="button" href="#remove-onion" aria-label="Remove Fresh Yellow Onions, 3 lb Bag">Remove</a>
            <a role="button" href="#save-onion" aria-label="Save for later Fresh Yellow Onions, 3 lb Bag">Save for later</a>
          </div>
          <div data-testid="quantity-stepper" aria-label="Quantity controls">
            <div role="button" aria-label="Remove one Fresh Yellow Onions, 3 lb Bag">-</div>
            <span aria-label="Quantity 1">1</span>
            <div role="button" aria-label="Add one Fresh Yellow Onions, 3 lb Bag">+</div>
          </div>
        </article>
      </section>

      <section data-testid="saved-for-later" aria-label="Saved for later">
        <h2>Saved for later</h2>
        <article data-testid="saved-item-card">
          <a href="/ip/Pokemon-TCG-Lumiose-City-Mini-Tin-Display-10-Mini-Tins/19994265476">
            <span>Pokemon TCG: Lumiose City Mini Tin Display</span>
          </a>
          <div aria-label="current price $259.40">$259.40</div>
          <a role="button" href="#remove-pokemon" aria-label="Remove Pokemon TCG: Lumiose City Mini Tin Display">Remove</a>
        </article>
      </section>

      <section data-testid="stale-spa-tree" hidden>
        <article>
          <a href="/ip/Pokemon-TCG-Lumiose-City-Mini-Tin-Display-10-Mini-Tins/19994265476">
            <span>Pokemon TCG: Lumiose City Mini Tin Display</span>
          </a>
          <div aria-label="current price $159.99">$159.99</div>
          <button>Remove</button>
        </article>
      </section>

      <section data-testid="usuals-carousel" aria-label="Don't forget your usuals">
        <h2>Don't forget your usuals</h2>
        <article data-testid="item-card">
          <a href="/ip/Great-Value-Tortilla-Chips-13-oz/9101">
            <span>Great Value Tortilla Chips, 13 oz</span>
          </a>
          <div data-testid="item-price">$2.24</div>
          <button>Add</button>
        </article>
      </section>

      <aside data-testid="checkout-summary">
        <div data-testid="subtotal-row">
          <span>Subtotal</span>
          <span>(1 item)</span>
          <span>
            <span>$3</span>
            <span>44</span>
          </span>
        </div>
        <div>Pickup below-$35-order minimum fee $6.99</div>
        <div data-testid="estimated-total-row">
          <span>Estimated total</span>
          <span>
            <span>$10</span>
            <span>43</span>
          </span>
        </div>
      </aside>
    </main>
  </body>
</html>`;

export const walmartLiveOnionMissingItemPriceCartFixtureHtml = `
<!doctype html>
<html>
  <body>
    <main>
      <h1>Cart (1 item)</h1>
      <section data-testid="active-cart-items" aria-label="Cart items">
        <article data-testid="cart-card-no-price" aria-label="Fresh Yellow Onions, 3 lb Bag">
          <a href="/ip/seort/10447842?athbdg=L1200" data-testid="cart-item-title">
            <span>Fresh Yellow Onions, 3 lb Bag</span>
          </a>
          <div data-testid="cart-actions-branch">
            <a role="button" href="#remove-onion" aria-label="Remove Fresh Yellow Onions, 3 lb Bag">Remove</a>
            <a role="button" href="#save-onion" aria-label="Save for later Fresh Yellow Onions, 3 lb Bag">Save for later</a>
          </div>
          <div data-testid="quantity-stepper" aria-label="Quantity controls">
            <div role="button" aria-label="Remove one Fresh Yellow Onions, 3 lb Bag">-</div>
            <span aria-label="Quantity 1">1</span>
            <div role="button" aria-label="Add one Fresh Yellow Onions, 3 lb Bag">+</div>
          </div>
        </article>
      </section>

      <section data-testid="sfl-grid" aria-label="Saved for later">
        <h2>Saved for later</h2>
        <div data-testid="sfl-line-items">
          <article data-testid="saved-item-card">
            <a href="/ip/Pokemon-TCG-Lumiose-City-Mini-Tin-Display-10-Mini-Tins/19994265476">
              <span>Pokemon TCG: Lumiose City Mini Tin Display</span>
            </a>
            <div aria-label="current price $259.40">$259.40</div>
            <a role="button" href="#remove-pokemon" aria-label="Remove Pokemon TCG: Lumiose City Mini Tin Display">Remove</a>
          </article>
        </div>
      </section>

      <section data-testid="usuals-carousel" aria-label="Don't forget your usuals">
        <h2>Don't forget your usuals</h2>
        <article data-testid="item-card">
          <a href="/ip/Great-Value-Tortilla-Chips-13-oz/9101">
            <span>Great Value Tortilla Chips, 13 oz</span>
          </a>
          <div data-testid="item-price">
            <span>$3</span><span>07</span>
          </div>
          <button>Add</button>
        </article>
      </section>

      <aside data-testid="checkout-summary">
        <div data-testid="subtotal-row">Subtotal (1 item)</div>
      </aside>
    </main>
  </body>
</html>`;

export const walmartLiveOnionAssociatedPriceCartFixtureHtml = `
<!doctype html>
<html>
  <body>
    <main>
      <h1>Cart (1 item)</h1>
      <section data-testid="active-cart-items" aria-label="Cart items">
        <article data-testid="cart-row-associated-price" aria-label="Fresh Yellow Onions, 3 lb Bag">
          <div data-testid="cart-line-identity-controls">
            <a href="/ip/seort/10447842?athbdg=L1200" data-testid="cart-item-title">
              <span>Fresh Yellow Onions, 3 lb Bag</span>
            </a>
            <div data-testid="cart-actions-branch">
              <a role="button" href="#remove-onion" aria-label="Remove Fresh Yellow Onions, 3 lb Bag">Remove</a>
              <a role="button" href="#save-onion" aria-label="Save for later Fresh Yellow Onions, 3 lb Bag">Save for later</a>
            </div>
            <div data-testid="quantity-stepper" aria-label="Quantity controls">
              <div role="button" aria-label="Remove one Fresh Yellow Onions, 3 lb Bag">-</div>
              <span aria-label="Quantity 1">1</span>
              <div role="button" aria-label="Add one Fresh Yellow Onions, 3 lb Bag">+</div>
            </div>
          </div>
          <div data-testid="cart-line-price-sibling">
            <div data-automation-id="product-price" aria-label="current price $3.44">
              <span>$3</span>
              <span>44</span>
            </div>
            <span data-testid="unit-price">7.2 cents/oz</span>
          </div>
        </article>
      </section>

      <section data-testid="recommendation-carousel" aria-label="Bought 4 times recommendations">
        <article data-testid="item-card">
          <a href="/ip/Recommended-Snack/8111"><span>Recommended Snack</span></a>
          <div data-testid="item-price"><span>$9</span><span>82</span></div>
          <button aria-label="Add Recommended Snack">Add</button>
        </article>
      </section>

      <aside data-testid="checkout-summary">
        <div data-testid="subtotal-row">
          <span>Subtotal</span>
          <span>(1 item)</span>
          <span>
            <span>$3</span>
            <span>44</span>
          </span>
        </div>
        <div>Pickup below-$35-order minimum fee $6.99</div>
        <div data-testid="estimated-total-row">
          <span>Estimated total</span>
          <span>
            <span>$10</span>
            <span>43</span>
          </span>
        </div>
      </aside>
    </main>
  </body>
</html>`;

export const walmartLoginFixtureHtml = `
<!doctype html>
<html>
  <body>
    <h1>Sign in</h1>
    <label>Enter your email</label>
  </body>
</html>`;

export const walmartChallengeFixtureHtml = `
<!doctype html>
<html>
  <body>
    <h1>Verify you are human</h1>
    <p>Complete this CAPTCHA to continue.</p>
  </body>
</html>`;

export const walmartUnexpectedLayoutFixtureHtml = `
<!doctype html>
<html>
  <body>
    <main>
      <p>Something changed and no normal product cards are visible.</p>
    </main>
  </body>
</html>`;

export const walmartBreadChipsAdversarialFixtureHtml = `
<!doctype html>
<html>
  <body>
    <main>
      <article data-smartcart-product data-item-id="1111" data-brand="Great Value" data-size="20 oz">
        <a href="/ip/Great-Value-White-Sandwich-Bread-20-oz/1111">
          <span data-automation-id="product-title">Great Value White Sandwich Bread, 20 oz</span>
        </a>
        <a href="/ip/Great-Value-Tortilla-Chips-13-oz/9101">Great Value Tortilla Chips, 13 oz</a>
        <span data-automation-id="product-price">$1.42</span>
        <button>Add</button>
      </article>
    </main>
  </body>
</html>`;

export const walmartPeanutButterAdversarialFixtureHtml = `
<!doctype html>
<html>
  <body>
    <main>
      <article data-smartcart-product data-item-id="2222" data-brand="Great Value" data-size="18 oz">
        <a href="/ip/Justins-Classic-Peanut-Butter-16-oz/3333">
          <span data-automation-id="product-title">Great Value Creamy Peanut Butter, 18 oz</span>
        </a>
        <span data-automation-id="product-price">$1.94</span>
        <button>Add</button>
      </article>
      <article data-smartcart-product data-item-id="2222" data-brand="Great Value" data-size="18 oz">
        <a href="/ip/Great-Value-Creamy-Peanut-Butter-18-oz/2222">
          <span data-automation-id="product-title">Great Value Creamy Peanut Butter, 18 oz</span>
        </a>
        <span data-automation-id="product-price">$1.94</span>
        <span class="fulfillment">Pickup today</span>
        <button>Add</button>
      </article>
      <article data-smartcart-product data-item-id="3333" data-brand="Justin's" data-size="16 oz">
        <a href="/ip/Justins-Classic-Peanut-Butter-16-oz/3333">
          <span data-automation-id="product-title">Justin's Classic Peanut Butter, 16 oz</span>
        </a>
        <span data-automation-id="product-price">$6.98</span>
        <span class="fulfillment">Pickup today</span>
        <button>Add</button>
      </article>
    </main>
  </body>
</html>`;

export const mockCandidates: ProductCandidate[] = [
  {
    candidateId: "cand-ground-beef",
    itemId: "1001",
    title: "Great Value 80/20 Ground Beef, 2 lb",
    brand: "Great Value",
    sizeText: "2 lb",
    currentPrice: 8.94,
    unitPriceText: "$4.47/lb",
    rating: 4.6,
    reviewCount: 311,
    sponsored: false,
    inStock: true,
    fulfillmentText: "Pickup today",
    productUrl: "https://www.walmart.com/ip/Great-Value-80-20-Ground-Beef-2-lb/1001",
    addButtonVisible: true,
  },
  {
    candidateId: "cand-buns",
    itemId: "2001",
    title: "Great Value Hamburger Buns, 8 Count",
    brand: "Great Value",
    sizeText: "8 count",
    currentPrice: 2.78,
    unitPriceText: "34.8 cents/ea",
    rating: 4.4,
    reviewCount: 942,
    sponsored: false,
    inStock: true,
    fulfillmentText: "Pickup today",
    productUrl: "https://www.walmart.com/ip/Great-Value-Hamburger-Buns-8-Count/2001",
    addButtonVisible: true,
  },
  {
    candidateId: "cand-cheese",
    itemId: "3001",
    title: "Great Value Mild Cheddar Cheese Slices, 12 Count",
    brand: "Great Value",
    sizeText: "8 oz",
    currentPrice: 2.22,
    unitPriceText: "27.8 cents/oz",
    rating: 4.5,
    reviewCount: 521,
    sponsored: false,
    inStock: true,
    fulfillmentText: "Pickup today",
    productUrl: "https://www.walmart.com/ip/Great-Value-Mild-Cheddar-Cheese-Slices/3001",
    addButtonVisible: true,
  },
  {
    candidateId: "cand-tortillas",
    itemId: "4001",
    title: "Mission Soft Taco Flour Tortillas, 10 Count",
    brand: "Mission",
    sizeText: "17.5 oz",
    currentPrice: 3.48,
    unitPriceText: "19.9 cents/oz",
    rating: 4.7,
    reviewCount: 1130,
    sponsored: false,
    inStock: true,
    fulfillmentText: "Pickup today",
    productUrl: "https://www.walmart.com/ip/Mission-Soft-Taco-Flour-Tortillas-10-Count/4001",
    addButtonVisible: true,
  },
  {
    candidateId: "cand-chicken",
    itemId: "5001",
    title: "Boneless Skinless Chicken Breasts, 4.7-6.1 lb Tray",
    brand: "Freshness Guaranteed",
    sizeText: "about 5 lb",
    currentPrice: 14.72,
    unitPriceText: "$2.94/lb",
    rating: 4.1,
    reviewCount: 804,
    sponsored: false,
    inStock: true,
    fulfillmentText: "Pickup today",
    productUrl: "https://www.walmart.com/ip/Boneless-Skinless-Chicken-Breasts/5001",
    addButtonVisible: true,
  },
  {
    candidateId: "cand-broccoli",
    itemId: "6001",
    title: "Great Value Frozen Broccoli Florets, 12 oz",
    brand: "Great Value",
    sizeText: "12 oz",
    currentPrice: 1.16,
    unitPriceText: "9.7 cents/oz",
    rating: 4.6,
    reviewCount: 734,
    sponsored: false,
    inStock: true,
    fulfillmentText: "Pickup today",
    productUrl: "https://www.walmart.com/ip/Great-Value-Frozen-Broccoli-Florets/6001",
    addButtonVisible: true,
  },
  {
    candidateId: "cand-eggs",
    itemId: "7001",
    title: "Great Value Large White Eggs, 18 Count",
    brand: "Great Value",
    sizeText: "18 count",
    currentPrice: 4.72,
    unitPriceText: "26.2 cents/ea",
    rating: 4.7,
    reviewCount: 2342,
    sponsored: false,
    inStock: true,
    fulfillmentText: "Pickup today",
    productUrl: "https://www.walmart.com/ip/Great-Value-Large-White-Eggs-18-Count/7001",
    addButtonVisible: true,
  },
  {
    candidateId: "cand-oatmeal",
    itemId: "8001",
    title: "Great Value Old Fashioned Oats, 42 oz",
    brand: "Great Value",
    sizeText: "42 oz",
    currentPrice: 4.18,
    unitPriceText: "10 cents/oz",
    rating: 4.8,
    reviewCount: 1288,
    sponsored: false,
    inStock: true,
    fulfillmentText: "Pickup today",
    productUrl: "https://www.walmart.com/ip/Great-Value-Old-Fashioned-Oats/8001",
    addButtonVisible: true,
  },
  {
    candidateId: "cand-apples",
    itemId: "9001",
    title: "Gala Apples, 3 lb Bag",
    brand: null,
    sizeText: "3 lb",
    currentPrice: 4.97,
    unitPriceText: "$1.66/lb",
    rating: 4.5,
    reviewCount: 618,
    sponsored: false,
    inStock: true,
    fulfillmentText: "Pickup today",
    productUrl: "https://www.walmart.com/ip/Gala-Apples-3-lb-Bag/9001",
    addButtonVisible: true,
  },
  {
    candidateId: "cand-chips",
    itemId: "9101",
    title: "Great Value Tortilla Chips, 13 oz",
    brand: "Great Value",
    sizeText: "13 oz",
    currentPrice: 2.24,
    unitPriceText: "17.2 cents/oz",
    rating: 4.4,
    reviewCount: 1782,
    sponsored: false,
    inStock: true,
    fulfillmentText: "Pickup today",
    productUrl: "https://www.walmart.com/ip/Great-Value-Tortilla-Chips-13-oz/9101",
    addButtonVisible: true,
  },
];
