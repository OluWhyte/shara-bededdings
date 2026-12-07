import React from 'react';
import { useEffect, useState } from 'react';

const HomePage = () => {
  const [categories, setCategories] = useState<Any[]>([]);
  const [products, setProducts] = useState<Any[]>([]);
  
  useEffect(() => {
    fetch('/api/categories')
      .then(res => res.json())
      .then(setCategories)
      .catch(console.error);
    
    fetch('/api/products?is_active=true')
      .then(res => res.json())
      .then(setProducts)
      .catch(console.error);
  }, []);
  
  return (
    <div className='max-w-4xl mx-auto p-4'>
      <h1 className='text-3xl font-bold mb-6'>Shara Beddings & Interiors</h1>
      
      <div className='grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 mb-8'>
        {products.map((product: Any) => (
          <div key={product.id} className='border rounded-lg p-4 hover:shadow-lg transition-shadow'>
            <h2 className='text-lg font-medium mb-2'>{product.name}</h2>
            <p className='text-gray-600 text-sm mb-3'>{product.short_description || product.description.substring(0, 100)}...</p>
            <p className='text-green-500 font-bold'>{product.price > 0 ? `$${product.price.toFixed(2)}` : 'Contact for price'}</p>
            <a
              href={`/product/${product.slug}`}
              className='btn-primary text-blue-600 hover:text-blue-800 mt-2 inline-block'
            }
            >View Details</a>
          </div>
        ))}
      </div>
    </div>
  );
};

export default HomePage;
